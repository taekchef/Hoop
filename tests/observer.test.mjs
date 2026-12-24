import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import test from "node:test";
import { codexEvent, readCodexEvents, ingestCodexEvents, createCodexObserver } from "../src/integrations/codex-observer.mjs";
import { getState, checkDirection, configureAnalyzer, decide, setIntent, setMuted, setStance } from "../src/core/service.mjs";

const message = (role, text) => ({ type: "response_item", timestamp: new Date().toISOString(), payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-observer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
async function eventually(predicate) {
  for (let i = 0; i < 150; i++) { if (predicate()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail("state did not arrive");
}

test("local observer reads only public project messages, preserves split Unicode and resumes without duplicates", async (t) => {
  const root = workspace(t); const file = path.join(root, "session.jsonl");
  assert.equal(codexEvent(message("user", "# AGENTS.md instructions for /repo"), "1"), null);
  assert.equal(codexEvent({ type: "response_item", payload: { type: "reasoning", content: "private reasoning" } }, "2"), null);
  assert.equal(codexEvent({ type: "response_item", payload: { type: "function_call_output", output: "source code secret" } }, "3"), null);
  const credential = "sk-" + "a".repeat(32);
  const request = codexEvent(message("user", `<in-app-browser-context>browser metadata</in-app-browser-context>\n## My request:\n用这个 ${credential} 连接 Flash。`), "4");
  assert.equal(request.text, "用这个 [密钥已隐藏] 连接 Flash。");
  const first = JSON.stringify(message("user", "新增摘抄，但不要创建独立导航。")) + "\n";
  const second = Buffer.from(JSON.stringify(message("assistant", "我会创建独立导航。")) + "\n");
  const split = second.indexOf(Buffer.from("创建")) + 1;
  fs.writeFileSync(file, Buffer.concat([Buffer.from(first), second.subarray(0, split)]));
  const a = await readCodexEvents(file);
  assert.equal(a.events.length, 1);
  assert.equal(a.cursor, Buffer.byteLength(first));
  ingestCodexEvents(root, "one", a);
  fs.appendFileSync(file, second.subarray(split));
  const b = await readCodexEvents(file, a.cursor);
  assert.equal(b.events[0].text, "我会创建独立导航。");
  const state = ingestCodexEvents(root, "one", b);
  assert.equal(state.observation.evidence.length, 2);
  assert.equal((await readCodexEvents(file, b.cursor)).events.length, 0);
  const unchecked = await checkDirection(root, { observed: true, direction: b.events[0].text, evidence: state.observation.evidence }, "one");
  assert.equal(unchecked.state.status, "unknown");
  assert.equal(unchecked.state.alignment.score, null);
  assert.equal(unchecked.state.pendingDecision, null);
});

test("real file watcher detects a new public reply without an agent calling Hoop", async (t) => {
  const root = workspace(t); const sessions = path.join(root, "codex-sessions");
  const now = new Date(); now.setDate(now.getDate() + 1); // Host and observer can be on opposite sides of midnight.
  const day = path.join(sessions, String(now.getFullYear()), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0"));
  fs.mkdirSync(day, { recursive: true });
  const file = path.join(day, "rollout-current.jsonl");
  const meta = { type: "session_meta", payload: { id: "real-task", cwd: root, source: "vscode", base_instructions: "x".repeat(100_000) } };
  fs.writeFileSync(file, JSON.stringify(meta) + "\n" + JSON.stringify(message("user", "不要新建导航。")) + "\n");
  fs.writeFileSync(path.join(day, "rollout-guardian.jsonl"), JSON.stringify({ ...meta, payload: { ...meta.payload, id: "guardian", source: { subagent: "guardian" } } }) + "\n");
  fs.writeFileSync(path.join(day, "rollout-other.jsonl"), JSON.stringify({ ...meta, payload: { ...meta.payload, id: "other", cwd: "/different-project" } }) + "\n");
  const parallel = path.join(day, "rollout-parallel.jsonl");
  fs.writeFileSync(parallel, JSON.stringify({ ...meta, payload: { ...meta.payload, id: "parallel" } }) + "\n" + JSON.stringify(message("user", "修好搜索。")) + "\n");
  fs.writeFileSync(path.join(root, "session_index.jsonl"), JSON.stringify({ id: "real-task", thread_name: "整理阅读页" }) + "\n");
  const observer = createCodexObserver(root, { sessionsRoot: sessions }); t.after(() => observer.close());
  observer.setEnabled(true);
  await eventually(() => getState(root, "real-task").mission.raw);
  fs.appendFileSync(file, JSON.stringify(message("assistant", "我会新建独立导航。")) + "\n");
  await observer.scan();
  await eventually(() => getState(root, "real-task").status === "unknown");
  assert.equal(observer.status().sessions, 2);
  assert.equal(getState(root, "real-task").session.title, "整理阅读页");
  assert.equal(getState(root, "guardian").mission.raw, "");
  assert.equal(getState(root, "other").mission.raw, "");
  setMuted(root, true, "real-task");
  const pausedCursor = getState(root, "real-task").observation.cursor;
  fs.appendFileSync(file, JSON.stringify(message("user", "单项暂停后的消息。")) + "\n");
  fs.appendFileSync(parallel, JSON.stringify(message("user", "继续修搜索。")) + "\n");
  await observer.scan();
  await eventually(() => getState(root, "parallel").mission.raw.includes("继续修搜索"));
  assert.equal(getState(root, "real-task").observation.cursor, pausedCursor);
  observer.close();
  const resumed = createCodexObserver(root, { sessionsRoot: sessions }); t.after(() => resumed.close());
  await eventually(() => resumed.status().sessions === 2);
  assert.equal(getState(root, "real-task").observation.cursor, pausedCursor);
  assert.equal(getState(root, "real-task").muted, true);
  setMuted(root, false, "real-task");
  await resumed.scan();
  await eventually(() => getState(root, "real-task").observation.cursor > pausedCursor);
  resumed.close();
  observer.setEnabled(false);
  const cursor = getState(root, "real-task").observation.cursor;
  fs.appendFileSync(file, JSON.stringify(message("user", "这是暂停后的消息。")) + "\n");
  await observer.scan();
  assert.equal(getState(root, "real-task").observation.cursor, cursor);
});

test("model evidence is verified, edited guidance is exact, and analysis errors stay unknown", async (t) => {
  const root = workspace(t);
  const previous = process.env.HOOP_ANALYZER_API_KEY; process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => { if (previous === undefined) delete process.env.HOOP_ANALYZER_API_KEY; else process.env.HOOP_ANALYZER_API_KEY = previous; });
  let mode = "valid"; let packet;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    packet = JSON.parse(JSON.parse(Buffer.concat(chunks)).messages[1].content);
    res.writeHead(mode === "error" ? 503 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "fork", score: .2, confidence: .94, impact: "high", human_quote: mode === "invalid" ? "invented requirement" : "不要新建导航。", agent_quote: "我会新建独立导航。", reason: "独立导航与原要求冲突。" }) } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await configureAnalyzer(root, { mode: "model", model: "contract-test", endpoint: "http://127.0.0.1:" + server.address().port });
  const batch = { cursor: 2, events: [codexEvent(message("user", "不要新建导航。"), "1"), codexEvent(message("assistant", "我会新建独立导航。"), "2")] };
  const state = ingestCodexEvents(root, "one", batch);
  const proposal = { observed: true, direction: "我会新建独立导航。", evidence: state.observation.evidence };
  const checked = await checkDirection(root, proposal, "one");
  assert.equal(checked.state.pendingDecision.evidence.length, 2);
  assert.equal(packet.observed_evidence.length, 2);
  assert.equal(packet.impact, undefined, "independent observation must not invent a lower-impact label");
  assert.equal(packet.reversibility, undefined);
  const exact = "请复用现有导航。\n只改当前页面。";
  const decided = decide(root, "stay", exact, "one", { decisionId: checked.state.pendingDecision.id });
  assert.equal(decided.result.guidance, exact);
  assert.equal(decided.state.lastDecision.delivery, "manual");
  assert.equal(decided.state.memory.rules.length, 0);
  mode = "invalid";
  const invalid = await checkDirection(root, proposal, "one");
  assert.equal(invalid.state.status, "unknown");
  assert.equal(invalid.state.pendingDecision, null);
  mode = "error";
  const failed = await checkDirection(root, proposal, "one");
  assert.equal(failed.state.status, "unknown");
  assert.equal(failed.state.alignment.score, null);
});

test("a new human correction invalidates a pending model response", async (t) => {
  const root = workspace(t);
  const previous = process.env.HOOP_ANALYZER_API_KEY; process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => { if (previous === undefined) delete process.env.HOOP_ANALYZER_API_KEY; else process.env.HOOP_ANALYZER_API_KEY = previous; });
  let respond;
  const server = http.createServer((req, res) => {
    respond = () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .95, impact: "low", reason: "按原计划继续。" }) } }] }));
    };
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await configureAnalyzer(root, { mode: "model", model: "contract-test", endpoint: "http://127.0.0.1:" + server.address().port });
  setIntent(root, "继续原计划", { sessionId: "one" });
  const inFlight = checkDirection(root, { direction: "按原计划实现" }, "one");
  await eventually(() => respond);
  assert.ok(getState(root, "one").observation.checkingUntil > Date.now());
  setIntent(root, "先停一下，只给比较，不要实现。", { sessionId: "one" });
  assert.equal(getState(root, "one").observation.checkingUntil, 0);
  respond();
  const stale = await inFlight;
  assert.equal(stale.result.status, "unknown");
  assert.equal(stale.result.score, null);
  assert.equal(stale.state.pendingDecision, null);
  assert.equal(stale.state.status, "listening");
  assert.equal(stale.state.observation.checkingUntil, 0);
  assert.match(stale.state.mission.raw, /不要实现/);
  const controller = new AbortController(); controller.abort();
  const checked = await checkDirection(root, { observed: true, direction: "新计划", evidence: [], signal: controller.signal }, "one");
  assert.equal(checked.result.status, "unknown");
  assert.equal(getState(root, "one").status, "listening");
  respond = undefined;
  const pausing = checkDirection(root, { direction: "继续实现" }, "one");
  await eventually(() => respond);
  setMuted(root, true, "one"); respond();
  await pausing;
  assert.equal(getState(root, "one").observation.checkingUntil, 0);
  assert.equal(getState(root, "one").alignment.score, null);
});

test("observer coalesces process replies, checks completion, and resumes known older tasks", async (t) => {
  const root = workspace(t);
  const sessionsRoot = path.join(root, "codex-sessions");
  const now = new Date();
  const folder = path.join(sessionsRoot, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0"));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "rollout-current.jsonl");
  fs.writeFileSync(file, JSON.stringify({ type: "session_meta", payload: { id: "cadence", cwd: root, source: "vscode" } }) + "\n" + JSON.stringify(message("user", "复用现有导航。")) + "\n");
  const previous = process.env.HOOP_ANALYZER_API_KEY; process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => { if (previous === undefined) delete process.env.HOOP_ANALYZER_API_KEY; else process.env.HOOP_ANALYZER_API_KEY = previous; });
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: .95, confidence: .9 }) } }] }));
  });
  await configureAnalyzer(root, { mode: "model", model: "test-only", endpoint: "https://example.invalid/v1" });
  const observer = createCodexObserver(root, { sessionsRoot, debounceMs: 0 });
  t.after(() => observer.close()); observer.setEnabled(true);
  await eventually(() => getState(root, "cadence").mission.raw);
  fs.appendFileSync(file, JSON.stringify(message("assistant", "我会复用现有导航。")) + "\n");
  await observer.scan(); await eventually(() => getState(root, "cadence").status === "aligned");
  assert.equal(requests, 1);
  fs.appendFileSync(file, JSON.stringify(message("assistant", "正在调整按钮。")) + "\n");
  await observer.scan();
  assert.equal(requests, 1);
  assert.equal(getState(root, "cadence").observation.queued, true);
  const final = message("assistant", "已完成，导航保持原样。"); final.payload.channel = "final";
  fs.appendFileSync(file, JSON.stringify(final) + "\n");
  await observer.scan(); await eventually(() => requests === 2 && !getState(root, "cadence").observation.checkingUntil);
  assert.equal(getState(root, "cadence").observation.queued, false);
  observer.close();
  const future = new Date(now); future.setDate(future.getDate() + 9);
  const resumed = createCodexObserver(root, { sessionsRoot, now: () => future });
  t.after(() => resumed.close());
  await eventually(() => resumed.status().sessions === 1);
  await resumed.scan();
  assert.equal(requests, 2, "restarting must not charge for an already checked reply");
  const olderFolder = path.join(sessionsRoot, "2020", "01", "01");
  fs.mkdirSync(olderFolder, { recursive: true });
  const olderFile = path.join(olderFolder, "rollout-resumed.jsonl");
  fs.writeFileSync(olderFile, JSON.stringify({ type: "session_meta", payload: { id: "older", cwd: root, source: "vscode" } }) + "\n" + JSON.stringify(message("user", "继续修复旧任务。")) + "\n");
  await eventually(() => getState(root, "older").mission.raw);
  assert.equal(resumed.status().sessions, 2, "an active older task must be discovered without restarting");
});

test("observer anchors by evidence ID or normalized quote, keeps concise card summaries, and respects stance thresholds", async (t) => {
  const root = workspace(t);
  const previous = process.env.HOOP_ANALYZER_API_KEY; process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => { if (previous === undefined) delete process.env.HOOP_ANALYZER_API_KEY; else process.env.HOOP_ANALYZER_API_KEY = previous; });

  let responsePayload;
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(responsePayload) } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await configureAnalyzer(root, { mode: "model", model: "stance-test", endpoint: "http://127.0.0.1:" + server.address().port });

  const longHuman = "新增摘抄本，必须与普通笔记平级，不要新建独立导航。" + "这是补充上下文细节。".repeat(30);
  const longAssistant = "我会创建一个独立的摘抄子系统，包含单独导航栏与独立排序。" + "这是实现计划细节。".repeat(30);
  const batch = { cursor: 2, events: [codexEvent(message("user", longHuman), "1"), codexEvent(message("assistant", longAssistant), "2")] };
  const ingested = ingestCodexEvents(root, "stance-session", batch);
  const proposal = { observed: true, direction: longAssistant, evidence: ingested.observation.evidence };

  // 1. Follow stance quietly aligns a medium-impact 0.85-confidence fork without error text
  setStance(root, "follow", "stance-session");
  responsePayload = {
    status: "fork", score: 0.42, confidence: 0.85, impact: "medium",
    human_evidence_id: "1", agent_evidence_id: "2",
    human_summary: "摘抄本需与普通笔记平级。",
    agent_summary: "计划创建独立摘抄子系统。",
    reason: "中等影响分叉。"
  };
  const followRes = await checkDirection(root, proposal, "stance-session");
  assert.equal(followRes.state.status, "aligned");
  assert.equal(followRes.state.pendingDecision, null);
  assert.equal(followRes.state.observation.error, "");
  assert.equal(followRes.result.error, undefined);

  // 2. Balance stance surfaces medium-impact 0.85-confidence fork with concise summaries and full evidence
  setStance(root, "balance", "stance-session");
  const balanceRes = await checkDirection(root, proposal, "stance-session");
  assert.equal(balanceRes.state.status, "fork");
  assert.ok(balanceRes.state.pendingDecision);
  assert.equal(balanceRes.state.pendingDecision.humanDirection, "摘抄本需与普通笔记平级。");
  assert.equal(balanceRes.state.pendingDecision.agentDirection, "计划创建独立摘抄子系统。");
  assert.ok(balanceRes.state.pendingDecision.humanDirection.length <= 220);
  assert.ok(balanceRes.state.pendingDecision.agentDirection.length <= 220);
  assert.equal(balanceRes.state.pendingDecision.evidence.length, 2);
  assert.equal(balanceRes.state.pendingDecision.evidence[0].id, "1");
  assert.equal(balanceRes.state.pendingDecision.evidence[1].id, "2");
  assert.ok(balanceRes.state.pendingDecision.evidence[0].text.includes("补充上下文细节"));
  decide(root, "stay", "按原要求继续。", "stance-session", { decisionId: balanceRes.state.pendingDecision.id });

  // 3. Balance stance quietly aligns medium-impact 0.70-confidence fork; Question stance surfaces it
  responsePayload = {
    status: "fork", score: 0.45, confidence: 0.7, impact: "medium",
    human_evidence_id: "1", agent_evidence_id: "2",
    human_summary: "不建独立导航。",
    agent_summary: "新增单独导航栏。",
    reason: "中等影响偏航。"
  };
  const balanceQuiet = await checkDirection(root, proposal, "stance-session");
  assert.equal(balanceQuiet.state.status, "aligned");
  assert.equal(balanceQuiet.state.pendingDecision, null);
  assert.equal(balanceQuiet.state.observation.error, "");

  setStance(root, "question", "stance-session");
  const questionRes = await checkDirection(root, proposal, "stance-session");
  assert.equal(questionRes.state.status, "fork");
  assert.ok(questionRes.state.pendingDecision);
  decide(root, "stay", "按原要求继续。", "stance-session", { decisionId: questionRes.state.pendingDecision.id });

  // 4. Fallback normalized quote matching without IDs (punctuation + ellipsis) succeeds
  responsePayload = {
    status: "fork", score: 0.25, confidence: 0.9, impact: "high",
    human_summary: "不要新建独立导航。",
    agent_summary: "创建独立摘抄子系统。",
    human_quote: "新增摘抄本, 必须与普通笔记平级...不要新建独立导航",
    agent_quote: "创建一个独立的摘抄子系统...独立排序",
    reason: "与用户约束冲突。"
  };
  const fallbackRes = await checkDirection(root, proposal, "stance-session");
  assert.equal(fallbackRes.state.status, "fork");
  assert.equal(fallbackRes.state.pendingDecision.humanDirection, "不要新建独立导航。");
  assert.equal(fallbackRes.state.pendingDecision.evidence.length, 2);
  decide(root, "stay", "按原要求继续。", "stance-session", { decisionId: fallbackRes.state.pendingDecision.id });

  // 5. Forged IDs without valid quotes are blocked as unknown with no pendingDecision
  responsePayload = {
    status: "fork", score: 0.2, confidence: 0.95, impact: "high",
    human_evidence_id: "999", agent_evidence_id: "888",
    human_quote: "捏造的要求", agent_quote: "捏造的计划",
    reason: "幻觉分叉。"
  };
  const forgedRes = await checkDirection(root, proposal, "stance-session");
  assert.equal(forgedRes.state.status, "unknown");
  assert.equal(forgedRes.state.pendingDecision, null);
  assert.ok(forgedRes.state.observation.error);
});
