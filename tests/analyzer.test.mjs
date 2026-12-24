import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeDirection, analyzeWithModel, compactEvidence, hostAssistedAnalysis, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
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

test("model truncation and observed gating errors return concise user-facing copy", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    choices: [{ finish_reason: "length", message: { content: "{\"status\":\"fork\"" } }]
  })));
  await assert.rejects(
    analyzeWithModel({ endpoint: "https://example.invalid/v1", model: "semantic-test", timeoutMs: 2000 }, "test-key", {}),
    { message: "模型回复太长被截断了，等下再试一次。" }
  );

  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-copy-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });
  await saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://example.invalid/v1", model: "semantic-test" });

  const state = { mission: { raw: "保留现有导航", constraints: [] }, memory: { rules: [] }, stance: "balanced" };
  const evidence = [
    { id: "h1", role: "human", text: "保留现有导航，不要新建侧边栏。", at: "2026-09-06T00:00:00Z" },
    { id: "a1", role: "assistant", text: "我打算加一个新的独立侧边栏。", at: "2026-09-06T00:00:01Z" }
  ];

  let nextModelResult;
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(nextModelResult) } }]
  })));

  nextModelResult = {
    status: "fork",
    score: 0.3,
    confidence: 0.95,
    impact: "high",
    human_quote: "不存在的原话",
    agent_quote: "我打算加一个新的独立侧边栏。"
  };
  const unverified = await analyzeDirection(projectDir, state, { observed: true, evidence });
  assert.equal(unverified.status, "unknown");
  assert.equal(unverified.error, "这次没能对上双方原话，先不打扰你。");

  nextModelResult = {
    status: "fork",
    score: 0.4,
    confidence: 0.6,
    impact: "medium",
    human_quote: "保留现有导航，不要新建侧边栏。",
    agent_quote: "我打算加一个新的独立侧边栏。"
  };
  const weakEvidence = await analyzeDirection(projectDir, state, { observed: true, evidence });
  assert.equal(weakEvidence.status, "unknown");
  assert.equal(weakEvidence.error, "目前看不出明显分歧，先继续观察。");
});
