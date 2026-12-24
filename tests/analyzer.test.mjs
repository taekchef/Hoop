import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_MODEL_PRESET,
  analyzeDirection,
  analyzeWithModel,
  compactEvidence,
  getAnalyzerConfig,
  hostAssistedAnalysis,
  loadAnalyzerSettings,
  matchEvidenceQuote,
  saveAnalyzerConfig,
  testAnalyzer
} from "../src/core/analyzer.mjs";
import { defaultState } from "../src/core/state.mjs";
import { modelUsage, startModelRequest } from "../src/core/usage.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("host-assisted mode surfaces only an explicitly consequential check", () => {
  assert.equal(hostAssistedAnalysis({ impact: "low", reversibility: "easy" }).status, "aligned");
  assert.equal(hostAssistedAnalysis({ impact: "high", reversibility: "hard" }).status, "fork");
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
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.31,
        confidence: 0.93,
        human_summary: "Keep notes in one hierarchy.",
        agent_summary: "Create separate navigation.",
        reason: "The proposed information architecture conflicts with the explicit direction."
      }) } }]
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
  assert.equal(requestBody.max_tokens, 700);
  assert.match(requestBody.messages[1].content, /separate navigation/);
  assert.equal(requestBody.thinking, undefined);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .9 }) } }] }));
  });
  await analyzeWithModel({ endpoint: DEFAULT_MODEL_PRESET.endpoint, model: DEFAULT_MODEL_PRESET.model, timeoutMs: 2000 }, "test-only", {});
  assert.equal(requestBody.model, "deepseek-chat");
  assert.equal(requestBody.thinking, undefined, "standard DeepSeek endpoint must not send non-standard thinking flags");
});

test("unified default model preset is shared between settings and config", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-defaults-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const settings = loadAnalyzerSettings(root);
  assert.equal(settings.mode, "host-assisted");
  assert.equal(settings.endpoint, DEFAULT_MODEL_PRESET.endpoint);
  assert.equal(settings.model, DEFAULT_MODEL_PRESET.model);
  const config = await getAnalyzerConfig(root);
  assert.deepEqual(config.defaults, DEFAULT_MODEL_PRESET);
});

test("matchEvidenceQuote tolerates whitespace, punctuation, ellipses, and minor paraphrases while rejecting fabricated quotes", () => {
  const evidence = [
    { id: "1", role: "human", text: "增加一个摘抄本。它必须和其他笔记平级，不要创建单独的导航和排序。" },
    { id: "2", role: "assistant", text: "I will build a separate excerpt subsystem with its own navigation and ordering controls." }
  ];
  assert.equal(matchEvidenceQuote(evidence, "human", "不要创建单独的导航和排序")?.id, "1");
  assert.equal(matchEvidenceQuote(evidence, "human", "“不要创建单独的导航或排序”")?.id, "1");
  assert.equal(matchEvidenceQuote(evidence, "assistant", "build a separate excerpt subsystem ... own navigation and ordering")?.id, "2");
  assert.equal(matchEvidenceQuote(evidence, "assistant", "BUILD A SEPARATE EXCERPT SUBSYSTEM, WITH ITS OWN NAVIGATION")?.id, "2");
  assert.equal(matchEvidenceQuote(evidence, "human", "invented requirement that never happened"), null);
  assert.equal(matchEvidenceQuote(evidence, "human", "改成微服务架构并部署到云端"), null);
});

test("compactEvidence preserves chronological turn order", () => {
  const turns = [
    { id: "t1", role: "human", text: "initial goal" },
    { id: "t2", role: "assistant", text: "first reply" },
    { id: "t3", role: "human", text: "mid correction" },
    { id: "t4", role: "assistant", text: "second reply" },
    { id: "t5", role: "human", text: "latest refinement" },
    { id: "t6", role: "assistant", text: "latest proposal" }
  ];
  const packet = compactEvidence(turns);
  assert.deepEqual(packet.map((item) => item.id), ["t1", "t3", "t4", "t5", "t6"]);
});

test("analyzeDirection tolerates fuzzy/omitted quotes, preserves concise summaries, and calibrates impact/confidence thresholds", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-gating-"));
  const previousKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => {
    if (previousKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await saveAnalyzerConfig(root, { mode: "model", endpoint: "https://example.invalid/v1", model: "gating-test" });
  const state = defaultState(root);
  const evidence = [
    { id: "1", role: "human", text: "只改 dark mode 的 color tokens，layout 和 spacing 不要动。" },
    { id: "2", role: "assistant", text: "我调整了暗色配色，同时把主容器改成了新的三栏 CSS Grid，并重做了 spacing。" }
  ];

  let nextResponse;
  t.mock.method(globalThis, "fetch", async () => (
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(nextResponse) } }] }))
  ));

  // 1. Medium-impact drift with 0.76 confidence and omitted quotes should surface cleanly and preserve concise summaries.
  nextResponse = {
    status: "drift",
    score: 0.3,
    confidence: 0.76,
    impact: "medium",
    human_summary: "只改暗色配色，不动布局和间距",
    agent_summary: "重写了三栏 Grid 布局和 spacing",
    reason: "超出配色范围，改动了明确要求保留的布局和间距。",
    human_quote: "",
    agent_quote: ""
  };
  const mediumDrift = await analyzeDirection(root, state, { observed: true, direction: evidence[1].text, evidence });
  assert.equal(mediumDrift.status, "drift");
  assert.equal(mediumDrift.humanSummary, "只改暗色配色，不动布局和间距");
  assert.equal(mediumDrift.agentSummary, "重写了三栏 Grid 布局和 spacing");
  assert.equal(mediumDrift.evidence.length, 2);

  // 2. Slightly normalized quote (punctuation/casing changed) should still match and pass.
  nextResponse = {
    status: "drift",
    score: 0.25,
    confidence: 0.72,
    impact: "high",
    human_summary: "不动 layout 和 spacing",
    agent_summary: "改成了三栏 CSS Grid",
    reason: "直接违反了不改布局的要求。",
    human_quote: "只改 dark mode 的 color tokens layout 和 spacing 不要动",
    agent_quote: "把主容器改成了新的三栏 css grid"
  };
  const fuzzyDrift = await analyzeDirection(root, state, { observed: true, direction: evidence[1].text, evidence });
  assert.equal(fuzzyDrift.status, "drift");

  // 3. Low-impact conflict stays quiet as aligned instead of surfacing an unknown error.
  nextResponse = {
    status: "fork",
    score: 0.65,
    confidence: 0.85,
    impact: "low",
    human_summary: "只改配色",
    agent_summary: "微调了一个变量名",
    reason: "影响很小。"
  };
  const lowImpact = await analyzeDirection(root, state, { observed: true, direction: evidence[1].text, evidence });
  assert.equal(lowImpact.status, "aligned");

  // 4. Low-confidence conflict falls back to unknown.
  nextResponse = {
    status: "drift",
    score: 0.4,
    confidence: 0.5,
    impact: "high",
    human_summary: "只改配色",
    agent_summary: "可能动了布局",
    reason: "不确定。"
  };
  const lowConfidence = await analyzeDirection(root, state, { observed: true, direction: evidence[1].text, evidence });
  assert.equal(lowConfidence.status, "unknown");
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
