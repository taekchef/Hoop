import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeDirection, analyzeWithModel, compactEvidence, hostAssistedAnalysis, keychainStore, readApiKey, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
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

test("analyzer selects split system prompts for observed vs proposal inputs", async (t) => {
  const prompts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    prompts.push(body.messages[0].content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 0.95, confidence: 0.9, impact: "low", reason: "ok" }) } }] }));
  });

  await analyzeWithModel({ endpoint: "https://example.invalid/v1", model: "test", timeoutMs: 2000 }, "key", {
    observed_evidence: [{ role: "human", text: "Keep it simple" }, { role: "assistant", text: "Keeping it simple" }]
  });
  await analyzeWithModel({ endpoint: "https://example.invalid/v1", model: "test", timeoutMs: 2000 }, "key", {
    human_direction: "Keep it simple",
    proposed_agent_direction: "Keep it simple"
  });

  const [observedPrompt, proposalPrompt] = prompts;
  assert.match(observedPrompt, /human_quote/);
  assert.match(observedPrompt, /agent_quote/);
  assert.doesNotMatch(observedPrompt, /human_summary/);
  assert.doesNotMatch(observedPrompt, /agent_summary/);

  assert.match(proposalPrompt, /human_summary/);
  assert.match(proposalPrompt, /agent_summary/);
  assert.doesNotMatch(proposalPrompt, /human_quote/);
  assert.doesNotMatch(proposalPrompt, /agent_quote/);
  assert.doesNotMatch(proposalPrompt, /observed_evidence/);
});

test("readApiKey caches Keychain lookups, invalidates on saveAnalyzerConfig, clears on 401, and reads env live", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-keychain-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  delete process.env.HOOP_ANALYZER_API_KEY;
  t.after(() => {
    keychainStore.clearCache();
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  let storedKey = "kc-key-1";
  let readCalls = 0;
  let writeCalls = 0;
  t.mock.method(keychainStore, "isSupported", () => true);
  t.mock.method(keychainStore, "read", async () => { readCalls++; return storedKey; });
  t.mock.method(keychainStore, "write", async (_account, key) => { writeCalls++; storedKey = key; });

  assert.equal(await readApiKey(projectDir), "kc-key-1");
  assert.equal(await readApiKey(projectDir), "kc-key-1");
  assert.equal(readCalls, 1, "repeated readApiKey calls must use the in-memory cache");

  // Environment variable overrides cache live
  process.env.HOOP_ANALYZER_API_KEY = "env-override";
  assert.equal(await readApiKey(projectDir), "env-override");
  delete process.env.HOOP_ANALYZER_API_KEY;
  assert.equal(await readApiKey(projectDir), "kc-key-1");
  assert.equal(readCalls, 1);

  // saveAnalyzerConfig with new key updates cache directly
  await saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://example.invalid/v1", model: "test", apiKey: "kc-key-2" });
  assert.equal(writeCalls, 1);
  assert.equal(await readApiKey(projectDir), "kc-key-2");
  assert.equal(readCalls, 1);

  // saveAnalyzerConfig without apiKey invalidates cache
  storedKey = "kc-key-rotated";
  await saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://example.invalid/v1", model: "test-2" });
  assert.equal(await readApiKey(projectDir), "kc-key-rotated");
  assert.equal(readCalls, 2);

  // HTTP 401 response evicts cache so next call re-reads Keychain
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({}), { status: 401 }));
  storedKey = "kc-key-after-401";
  const state = { mission: { raw: "Keep it simple", constraints: [] }, memory: { rules: [] }, stance: "balance" };
  await assert.rejects(analyzeDirection(projectDir, state, { direction: "Rewrite everything" }), /密钥无效/);
  assert.equal(await readApiKey(projectDir), "kc-key-after-401");
  assert.equal(readCalls, 3);
});
