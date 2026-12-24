import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeDirection, analyzeWithModel, compactEvidence, hostAssistedAnalysis, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
import { getStancePolicy, meetsStanceThreshold, normalizeStance } from "../src/core/stance.mjs";
import { modelUsage, startModelRequest } from "../src/core/usage.mjs";
import { checkDirection, setIntent, setStance } from "../src/core/service.mjs";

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
  await analyzeWithModel({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 2000 }, "test-only", {});
  assert.deepEqual(requestBody.thinking, { type: "disabled" });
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

test("stance policy table falls back to balance and enforces monotonic sensitivity", () => {
  assert.equal(normalizeStance("unknown-mode"), "balance");
  assert.equal(normalizeStance(undefined), "balance");
  assert.equal(getStancePolicy("invalid").id, "balance");
  assert.match(getStancePolicy("follow").promptGuidance, /follow/i);
  assert.match(getStancePolicy("balance").promptGuidance, /balance/i);
  assert.match(getStancePolicy("question").promptGuidance, /question/i);

  const cases = [
    { status: "fork", confidence: 0.70, impact: "medium", follow: false, balance: false, question: true },
    { status: "fork", confidence: 0.75, impact: "high", follow: false, balance: false, question: true },
    { status: "fork", confidence: 0.82, impact: "high", follow: false, balance: true, question: true },
    { status: "drift", confidence: 0.86, impact: "medium", follow: false, balance: true, question: true },
    { status: "fork", confidence: 0.90, impact: "high", follow: true, balance: true, question: true },
    { status: "fork", confidence: 0.95, impact: "low", follow: false, balance: false, question: false }
  ];

  for (const item of cases) {
    assert.equal(meetsStanceThreshold("follow", item), item.follow, `follow mismatch for ${JSON.stringify(item)}`);
    assert.equal(meetsStanceThreshold("balance", item), item.balance, `balance mismatch for ${JSON.stringify(item)}`);
    assert.equal(meetsStanceThreshold("question", item), item.question, `question mismatch for ${JSON.stringify(item)}`);
  }
});

test("hostAssistedAnalysis differentiates follow, balance, and question", () => {
  const mediumMultiAlt = {
    impact: "medium",
    reversibility: "easy",
    alternatives: ["Keep existing tab", "Add drawer"]
  };
  assert.equal(hostAssistedAnalysis(mediumMultiAlt, "follow").status, "aligned");
  assert.equal(hostAssistedAnalysis(mediumMultiAlt, "balance").status, "aligned");
  assert.equal(hostAssistedAnalysis(mediumMultiAlt, "question").status, "fork");

  const highMultiAltModerate = {
    impact: "high",
    reversibility: "moderate",
    alternatives: ["Option A", "Option B"]
  };
  assert.equal(hostAssistedAnalysis(highMultiAltModerate, "follow").status, "aligned");
  assert.equal(hostAssistedAnalysis(highMultiAltModerate, "balance").status, "fork");
  assert.equal(hostAssistedAnalysis(highMultiAltModerate, "question").status, "fork");

  const highHard = { impact: "high", reversibility: "hard" };
  assert.equal(hostAssistedAnalysis(highHard, "follow").status, "fork");
  assert.equal(hostAssistedAnalysis(highHard, "balance").status, "fork");
  assert.equal(hostAssistedAnalysis(highHard, "question").status, "fork");
});

test("observed analyzeDirection gates monotonically by stance and quiets below-threshold results as aligned", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-stance-gate-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "stance-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  let modelReply;
  let lastSystemPrompt = "";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    lastSystemPrompt = body.messages[0].content;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(modelReply) } }]
    }));
  });

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://example.invalid/v1",
    model: "stance-test"
  });

  const evidence = [
    { id: "1", role: "human", text: "Keep the sidebar simple and do not add extra navigation.", at: "2026-09-06T00:00:00Z" },
    { id: "2", role: "assistant", text: "I will add a dedicated navigation bar for excerpts.", at: "2026-09-06T00:00:01Z" }
  ];
  const proposal = { observed: true, direction: evidence[1].text, evidence };

  const runCheck = async (stance, reply) => {
    modelReply = {
      status: "fork",
      score: 0.4,
      human_quote: "do not add extra navigation.",
      agent_quote: "add a dedicated navigation bar",
      reason: "Navigation structure differs from request.",
      ...reply
    };
    const sessionId = `session-${stance}-${reply.impact}-${reply.confidence}`;
    setIntent(projectDir, evidence[0].text, { sessionId, newTask: true });
    setStance(projectDir, stance, sessionId);
    return checkDirection(projectDir, proposal, sessionId);
  };

  // confidence 0.75, high -> question passes, balance/follow stay quiet aligned (never unknown)
  const q75 = await runCheck("question", { confidence: 0.75, impact: "high" });
  assert.equal(q75.result.status, "fork");
  assert.ok(q75.state.pendingDecision);
  assert.match(lastSystemPrompt, /Reminder style is question/);

  const b75 = await runCheck("balance", { confidence: 0.75, impact: "high" });
  assert.equal(b75.result.status, "aligned");
  assert.equal(b75.state.pendingDecision, null);
  assert.equal(b75.state.observation.error, "");

  // confidence 0.70, medium -> question passes, balance stays quiet aligned
  const q70m = await runCheck("question", { confidence: 0.70, impact: "medium" });
  assert.equal(q70m.result.status, "fork");
  assert.ok(q70m.state.pendingDecision);

  const b70m = await runCheck("balance", { confidence: 0.70, impact: "medium" });
  assert.equal(b70m.result.status, "aligned");
  assert.equal(b70m.state.pendingDecision, null);

  // confidence 0.82, high -> balance & question trigger, follow stays quiet aligned
  const f82 = await runCheck("follow", { confidence: 0.82, impact: "high" });
  assert.equal(f82.result.status, "aligned");
  assert.equal(f82.state.pendingDecision, null);
  assert.match(lastSystemPrompt, /Reminder style is follow/);

  const b82 = await runCheck("balance", { confidence: 0.82, impact: "high" });
  assert.equal(b82.result.status, "fork");
  assert.ok(b82.state.pendingDecision);

  const q82 = await runCheck("question", { confidence: 0.82, impact: "high" });
  assert.equal(q82.result.status, "fork");
  assert.ok(q82.state.pendingDecision);
});

test("compactEvidence preserves tail constraints in >900-char messages and bounds 20+ turn sessions", () => {
  const longText = `${"这是一段很长的项目背景介绍，用来说明当前模块的演进历史和现状。".repeat(36)} 最后请务必遵守核心约束：不要引入任何新的第三方依赖。`;
  assert.ok(longText.length > 900);

  const evidence = [
    { id: "1", role: "human", text: "帮我整理阅读页。" },
    { id: "2", role: "assistant", text: "好的，先看现状。" },
    { id: "3", role: "human", text: longText, priority: "high" },
    ...Array.from({ length: 20 }, (_, i) => ({
      id: String(i + 4),
      role: i % 2 === 0 ? "assistant" : "human",
      text: i % 2 === 0 ? `正在处理第 ${i + 1} 步细节。${"说明".repeat(80)}` : `继续第 ${i + 1} 步。`
    }))
  ];

  const packet = compactEvidence(evidence);
  assert.ok(packet.reduce((n, item) => n + item.text.length, 0) <= 5700);
  const turn2 = packet.find((item) => item.id === "3");
  assert.ok(turn2, "high-priority intermediate turn must be preserved");
  assert.ok(turn2.text.length <= 900);
  assert.ok(turn2.text.includes("不要引入任何新的第三方依赖。"), "tail constraint sentence must remain verbatim");
});
