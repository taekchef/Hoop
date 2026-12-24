import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeWithModel, compactEvidence, hostAssistedAnalysis, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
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
  assert.equal(requestBody.max_tokens, 1000);
  assert.match(requestBody.messages[0].content, /stay_instruction/);
  assert.match(requestBody.messages[0].content, /compare_instruction/);
  assert.match(requestBody.messages[1].content, /separate navigation/);
  assert.equal(requestBody.thinking, undefined);
  assert.equal(result.stayInstruction, "");
  assert.equal(result.compareInstruction, "");
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .9 }) } }] }));
  });
  const aligned = await analyzeWithModel({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 2000 }, "test-only", {});
  assert.deepEqual(requestBody.thinking, { type: "disabled" });
  assert.equal(aligned.stayInstruction, "");
  assert.equal(aligned.compareInstruction, "");
});

test("parseJson handles optional, long, and missing steering drafts safely", async (t) => {
  const longDraft = `  Keep notes peer-level. ${"x".repeat(420)}  `;
  const responses = [
    {
      status: "drift",
      score: 0.25,
      confidence: 0.91,
      impact: "high",
      human_summary: "Keep notes peer-level.",
      agent_summary: "Add a separate sidebar.",
      reason: "Introduces separate navigation.",
      stay_instruction: longDraft,
      compare_instruction: "  Pause implementation and compare keeping notes peer-level vs. adding a sidebar.  "
    },
    {
      status: "unknown",
      score: 0.5,
      confidence: 0.4,
      stay_instruction: null,
      compare_instruction: { nested: "ignored" }
    }
  ];
  let index = 0;
  t.mock.method(globalThis, "fetch", async () => {
    const payload = responses[index++];
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
  });

  const drift = await analyzeWithModel({ endpoint: "https://example.invalid/v1", model: "draft-test", timeoutMs: 2000 }, "test-only", {});
  assert.equal(drift.status, "drift");
  assert.equal(drift.stayInstruction.length, 360);
  assert.match(drift.stayInstruction, /^Keep notes peer-level\./);
  assert.equal(drift.compareInstruction, "Pause implementation and compare keeping notes peer-level vs. adding a sidebar.");

  const unknown = await analyzeWithModel({ endpoint: "https://example.invalid/v1", model: "draft-test", timeoutMs: 2000 }, "test-only", {});
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.stayInstruction, "");
  assert.equal(unknown.compareInstruction, "");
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
        reason: "The proposed hierarchy contradicts the user's explicit constraint.",
        stay_instruction: "请把摘抄本放在普通笔记同级，不要新建独立导航和排序。",
        compare_instruction: "请先暂停实现，对比同级方案与独立摘抄区在导航和排序上的差异再让我决定。"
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
  assert.equal(state.pendingDecision.instructions.stay, "请把摘抄本放在普通笔记同级，不要新建独立导航和排序。");
  assert.equal(state.pendingDecision.instructions.compare, "请先暂停实现，对比同级方案与独立摘抄区在导航和排序上的差异再让我决定。");
});
