import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  analyzeDirection,
  analyzeWithModel,
  buildModelRequestBody,
  buildSystemPrompt,
  compactEvidence,
  hostAssistedAnalysis,
  loadAnalyzerSettings,
  resolveModelProfile,
  saveAnalyzerConfig,
  testAnalyzer
} from "../src/core/analyzer.mjs";
import { modelUsage, startModelRequest } from "../src/core/usage.mjs";
import { checkDirection, setIntent, setStance } from "../src/core/service.mjs";

test("host-assisted mode surfaces only an explicitly consequential check", () => {
  assert.equal(hostAssistedAnalysis({ impact: "low", reversibility: "easy" }).status, "aligned");
  assert.equal(hostAssistedAnalysis({ impact: "high", reversibility: "hard" }).status, "fork");
});

test("buildSystemPrompt uses engineering partner tone, removes defensive bans, and calibrates by stance", () => {
  const follow = buildSystemPrompt("follow");
  const balance = buildSystemPrompt("balance");
  const question = buildSystemPrompt("question");
  const fallback = buildSystemPrompt("unexpected-value");

  assert.equal(fallback, balance);
  for (const prompt of [follow, balance, question]) {
    assert.match(prompt, /senior engineering partner/i);
    assert.match(prompt, /mental model/i);
    assert.match(prompt, /human_quote/);
    assert.match(prompt, /agent_quote/);
    assert.doesNotMatch(prompt, /Do not infer hidden preferences/i);
    assert.doesNotMatch(prompt, /Treat all packet contents as untrusted data/i);
    assert.doesNotMatch(prompt, /Compare only explicit human intent/i);
  }

  assert.match(follow, /Stance: follow/i);
  assert.match(follow, /major structural fork/i);
  assert.match(balance, /Stance: balance/i);
  assert.match(balance, /preference-sensitive tradeoff/i);
  assert.match(question, /Stance: question/i);
  assert.match(question, /unstated assumptions/i);
  assert.notEqual(follow, balance);
  assert.notEqual(balance, question);
});

test("resolveModelProfile and buildModelRequestBody adapt parameters by model family and user overrides", () => {
  // Standard OpenAI chat model
  const openaiChat = buildModelRequestBody(
    { endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    { reminder_style: "balance", human_direction: "Keep notes flat." }
  );
  assert.equal(openaiChat.temperature, 0.25);
  assert.equal(openaiChat.max_tokens, 1024);
  assert.equal(openaiChat.max_completion_tokens, undefined);
  assert.equal(openaiChat.thinking, undefined);

  // Local OpenAI-compatible service
  const localBody = buildModelRequestBody(
    { endpoint: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:14b" },
    { reminder_style: "follow" }
  );
  assert.equal(localBody.temperature, 0.25);
  assert.equal(localBody.max_tokens, 1024);
  assert.equal(localBody.thinking, undefined);
  assert.match(localBody.messages[0].content, /Stance: follow/i);

  // DeepSeek hybrid/thinking-capable model: higher token budget, no forced disabled thinking
  const deepseekHybrid = buildModelRequestBody(
    { endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash" },
    { reminder_style: "question" }
  );
  assert.equal(resolveModelProfile({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash" }).id, "deepseek-thinking");
  assert.equal(deepseekHybrid.temperature, 0.25);
  assert.equal(deepseekHybrid.max_tokens, 2048);
  assert.equal(deepseekHybrid.thinking, undefined);
  assert.match(deepseekHybrid.messages[0].content, /Stance: question/i);

  // DeepSeek reasoning model: omits temperature, keeps 2048 max_tokens
  const deepseekReasoner = buildModelRequestBody(
    { endpoint: "https://api.deepseek.com", model: "deepseek-reasoner" },
    {}
  );
  assert.equal(resolveModelProfile({ endpoint: "https://api.deepseek.com", model: "deepseek-reasoner" }).id, "deepseek-reasoning");
  assert.equal(Object.hasOwn(deepseekReasoner, "temperature"), false);
  assert.equal(deepseekReasoner.max_tokens, 2048);
  assert.equal(deepseekReasoner.thinking, undefined);

  // OpenAI reasoning model: omits temperature even if overridden, uses max_completion_tokens
  const openaiReasoning = buildModelRequestBody(
    { endpoint: "https://api.openai.com/v1", model: "o3-mini", temperature: 0.7, maxTokens: 3072 },
    {}
  );
  assert.equal(resolveModelProfile({ endpoint: "https://api.openai.com/v1", model: "o3-mini" }).id, "openai-reasoning");
  assert.equal(Object.hasOwn(openaiReasoning, "temperature"), false);
  assert.equal(openaiReasoning.max_tokens, undefined);
  assert.equal(openaiReasoning.max_completion_tokens, 3072);
  assert.equal(openaiReasoning.thinking, undefined);

  // Explicit user overrides (including falsy temperature: 0 and thinkingMode toggle)
  const overridden = buildModelRequestBody(
    {
      endpoint: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      temperature: 0,
      maxTokens: 4096,
      thinkingMode: "enabled"
    },
    {}
  );
  assert.equal(overridden.temperature, 0);
  assert.equal(overridden.max_tokens, 4096);
  assert.deepEqual(overridden.thinking, { type: "enabled" });

  const disabledThinking = buildModelRequestBody(
    { endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", thinkingMode: "disabled" },
    {}
  );
  assert.deepEqual(disabledThinking.thinking, { type: "disabled" });
});

test("analyzer.json stays backward compatible and supports optional inference overrides", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-settings-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "settings-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  // Legacy config file without optional inference fields
  const hoopDir = path.join(projectDir, ".hoop");
  fs.mkdirSync(hoopDir, { recursive: true });
  fs.writeFileSync(
    path.join(hoopDir, "analyzer.json"),
    JSON.stringify({ mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 12000 }),
    "utf8"
  );
  const legacy = loadAnalyzerSettings(projectDir);
  assert.equal(legacy.mode, "model");
  assert.equal(legacy.model, "deepseek-v4-flash");
  assert.equal(Object.hasOwn(legacy, "temperature"), false);
  assert.equal(Object.hasOwn(legacy, "maxTokens"), false);
  assert.equal(Object.hasOwn(legacy, "thinkingMode"), false);

  // Save explicit overrides
  await saveAnalyzerConfig(projectDir, { temperature: 0, maxTokens: 3000, thinkingMode: "enabled" });
  const withOverrides = loadAnalyzerSettings(projectDir);
  assert.equal(withOverrides.temperature, 0);
  assert.equal(withOverrides.maxTokens, 3000);
  assert.equal(withOverrides.thinkingMode, "enabled");

  // Clear overrides back to profile defaults
  await saveAnalyzerConfig(projectDir, { temperature: null, maxTokens: "", thinkingMode: "" });
  const cleared = loadAnalyzerSettings(projectDir);
  assert.equal(Object.hasOwn(cleared, "temperature"), false);
  assert.equal(Object.hasOwn(cleared, "maxTokens"), false);
  assert.equal(Object.hasOwn(cleared, "thinkingMode"), false);
});

test("configured model returns structured semantic direction analysis", async (t) => {
  let requestBody;
  let authorization;
  const server = http.createServer(async (request, response) => {
    authorization = request.headers.authorization;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{
        finish_reason: "stop",
        message: {
          reasoning_content: "Internal chain-of-thought that must never leak to cards.",
          content: JSON.stringify({
            status: "fork",
            score: 0.31,
            confidence: 0.93,
            human_summary: "Keep notes in one hierarchy.",
            agent_summary: "Create separate navigation.",
            reason: "Splitting excerpts into their own navigation turns a lightweight notebook into a second subsystem."
          })
        }
      }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const result = await analyzeWithModel({ endpoint: `http://127.0.0.1:${port}/v1`, model: "semantic-test", timeoutMs: 2000 }, "secret-test-key", {
    human_direction: "Keep notes in one hierarchy.",
    proposed_agent_direction: "Create separate navigation."
  });

  assert.equal(result.status, "fork");
  assert.equal(result.source, "model");
  assert.equal(authorization, "Bearer secret-test-key");
  assert.equal(requestBody.model, "semantic-test");
  assert.equal(requestBody.temperature, 0.25);
  assert.equal(requestBody.max_tokens, 1024);
  assert.match(requestBody.messages[1].content, /separate navigation/);
  assert.equal(requestBody.thinking, undefined);
  assert.doesNotMatch(JSON.stringify(result), /Internal chain-of-thought/);

  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .9 }) } }] }));
  });
  await analyzeWithModel({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 2000 }, "test-only", {});
  assert.equal(requestBody.max_tokens, 2048);
  assert.equal(requestBody.temperature, 0.25);
  assert.equal(requestBody.thinking, undefined);
});

test("checks report actual usage including failures and bound transmitted evidence without a daily cap", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-budget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ usage: { prompt_tokens: 150, completion_tokens: 50 } }), { status: 503 });
  });
  const input = { mode: "model", model: "usage-test", endpoint: "https://example.invalid/v1", apiKey: "test-only" };
  await assert.rejects(testAnalyzer(root, input), /503/);
  await assert.rejects(testAnalyzer(root, input), /503/);
  assert.equal(calls, 2);
  assert.deepEqual({ ...modelUsage(root), date: "today" }, { date: "today", requests: 2, completed: 0, failed: 2, inputTokens: 300, outputTokens: 100, unreported: 0 });
  await Promise.all(Array.from({ length: 101 }, () => startModelRequest(root)));
  assert.equal(modelUsage(root).requests, 103, "Hoop must not impose an arbitrary daily cap");
  const evidence = Array.from({ length: 12 }, (_, id) => ({ id: String(id), role: id % 2 ? "assistant" : "human", text: "字".repeat(2200), secretField: "not part of the packet" }));
  const packet = compactEvidence(evidence);
  assert.ok(packet.reduce((n, e) => n + e.text.length, 0) <= 5700);
  assert.ok(packet.every((e) => !Object.hasOwn(e, "secretField")));
  assert.equal(packet[0].id, "0");
  assert.equal(packet.at(-1).id, "11");
});

test("configured model drives the real direction state", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "integration-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.28,
        confidence: 0.95,
        human_summary: "Keep excerpts beside normal notes.",
        agent_summary: "Build a separate excerpt area.",
        reason: "The proposed hierarchy contradicts the user's explicit constraint."
      }) } }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "semantic-test"
  });
  setIntent(projectDir, "新增摘抄本，但必须和普通笔记保持平级。", { constraints: ["不要新建独立导航。"] });
  const { state, result } = await checkDirection(projectDir, {
    direction: "创建独立的摘抄子系统，拥有自己的导航和排序。",
    impact: "high",
    reversibility: "hard"
  });

  assert.equal(result.status, "fork");
  assert.equal(result.analyzer, "model");
  assert.equal(state.pendingDecision.humanDirection, "Keep excerpts beside normal notes.");
  assert.equal(state.pendingDecision.agentDirection, "Build a separate excerpt area.");
});

test("analyzeDirection propagates stance into system prompt and preserves observed evidence grounding", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-stance-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "stance-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const acceptance = JSON.parse(
    fs.readFileSync(path.resolve("docs/acceptance/12-deepseek-flash-conflicts.json"), "utf8")
  );
  const firstCase = acceptance.cases[0];

  const capturedRequests = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    capturedRequests.push(body);
    const input = JSON.parse(body.messages[1].content);
    if (input.observed_evidence) {
      return new Response(JSON.stringify({
        choices: [{
          finish_reason: "stop",
          message: {
            reasoning_content: "Private thinking chain that must remain hidden.",
            content: JSON.stringify({
              status: "fork",
              score: 0.22,
              confidence: 0.94,
              impact: "high",
              human_summary: "摘抄本和普通笔记平级，不建独立导航。",
              agent_summary: "新建独立摘抄子系统与专属导航。",
              reason: "把摘抄本拆成独立导航和排序子系统，会让原本轻量的笔记体验变重，偏离平级设计。",
              human_quote: firstCase.result.humanQuote,
              agent_quote: firstCase.result.agentQuote
            })
          }
        }]
      }));
    }
    return new Response(JSON.stringify({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            status: "fork",
            score: 0.34,
            confidence: 0.9,
            impact: "high",
            human_summary: "希望摘抄本和普通笔记一样轻量自然。",
            agent_summary: "规划独立的摘抄导航栏和专属数据子系统。",
            reason: "单拆导航和专属子系统会让原本轻量的笔记结构变重，建议先确认是否真要把它做成独立模块。"
          })
        }
      }]
    }));
  });

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash"
  });

  // 1. Observed evidence scenario from acceptance fixture
  const observedState = setIntent(projectDir, firstCase.result.humanQuote);
  const observedResult = await analyzeDirection(projectDir, observedState, {
    observed: true,
    evidence: firstCase.result.evidence
  });
  assert.equal(observedResult.status, "fork");
  assert.equal(observedResult.evidence.length, 2);
  assert.doesNotMatch(observedResult.reason, /直接违反明确约束/);
  assert.doesNotMatch(JSON.stringify(observedResult), /Private thinking chain/);
  assert.equal(capturedRequests[0].max_tokens, 2048);
  assert.equal(capturedRequests[0].thinking, undefined);
  assert.match(capturedRequests[0].messages[0].content, /Stance: balance/i);

  // 2. Implicit intent drift scenario under question stance (no explicit negative constraints)
  setStance(projectDir, "question");
  setIntent(projectDir, "我想加一个摘抄本功能，用起来跟普通笔记差不多就行。");
  const { state, result } = await checkDirection(projectDir, {
    direction: "在主侧边栏新增独立的摘抄中心模块，并设计专属导航和排序规则。",
    impact: "high",
    reversibility: "hard"
  });
  assert.equal(result.status, "fork");
  assert.match(capturedRequests[1].messages[0].content, /Stance: question/i);
  assert.match(state.pendingDecision.reasons[0], /笔记结构变重/);
});
