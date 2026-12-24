import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeWithModel, compactEvidence, DEFAULTS, getAnalyzerConfig, hostAssistedAnalysis, PRESETS, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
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

test("getAnalyzerConfig exposes defaults, presets, and configured status", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-meta-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  const initial = await getAnalyzerConfig(projectDir);
  assert.equal(initial.configured, false);
  assert.equal(initial.mode, DEFAULTS.mode);
  assert.equal(initial.endpoint, DEFAULTS.endpoint);
  assert.equal(initial.model, DEFAULTS.model);
  assert.deepEqual(initial.defaults, DEFAULTS);
  assert.deepEqual(initial.presets, PRESETS);
  assert.ok(initial.presets.some((preset) => preset.id === "deepseek" && preset.endpoint === "https://api.deepseek.com" && preset.model === "deepseek-v4-flash"));

  const saved = await saveAnalyzerConfig(projectDir, { mode: "host-assisted" });
  assert.equal(saved.configured, true);
  assert.equal(saved.mode, "host-assisted");
});

test("first-time model setup skips endpoint-change guard, saved model enforces it, and host-assisted restores cleanly", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-guard-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  delete process.env.HOOP_ANALYZER_API_KEY;
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  // First-time testAnalyzer from unconfigured default must not trigger endpoint-change key error.
  await assert.rejects(
    testAnalyzer(projectDir, { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash" }),
    /还没有保存模型密钥/
  );

  // First-time saveAnalyzerConfig from unconfigured default succeeds without endpoint-change key error.
  const configured = await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash"
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.mode, "model");
  assert.equal(configured.endpoint, "https://api.deepseek.com");
  assert.equal(configured.model, "deepseek-v4-flash");

  // Updating model name on the same saved endpoint is allowed without re-entering the key.
  const sameEndpoint = await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-chat"
  });
  assert.equal(sameEndpoint.model, "deepseek-chat");

  // Changing an already-saved model endpoint without a key must fail in both saveAnalyzerConfig and testAnalyzer.
  await assert.rejects(
    saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    /更换接口时，请填写该接口的密钥/
  );
  await assert.rejects(
    testAnalyzer(projectDir, { mode: "model", endpoint: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    /更换接口时，请填写该接口的密钥/
  );

  // Providing an explicit apiKey permits testing a new endpoint.
  t.mock.method(globalThis, "fetch", async () => (
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 0.95, confidence: 0.95 }) } }] }))
  ));
  const tested = await testAnalyzer(projectDir, {
    mode: "model",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "explicit-new-key"
  });
  assert.equal(tested.ok, true);
  assert.equal(tested.mode, "model");

  // Switching back to host-assisted skips endpoint-change guard and endpoint validation.
  const hostTest = await testAnalyzer(projectDir, { mode: "host-assisted" });
  assert.deepEqual(hostTest, { ok: true, mode: "host-assisted" });

  const hostSaved = await saveAnalyzerConfig(projectDir, { mode: "host-assisted", endpoint: "not-a-valid-url" });
  assert.equal(hostSaved.mode, "host-assisted");
  assert.equal(hostSaved.configured, true);

  // After switching back to host-assisted, configuring a new model endpoint does not hit the saved-model endpoint guard.
  const reconfigured = await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-4.1-mini"
  });
  assert.equal(reconfigured.mode, "model");
  assert.equal(reconfigured.endpoint, "https://api.openai.com/v1");
  assert.equal(reconfigured.model, "gpt-4.1-mini");
});
