import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { missionContext } from "../src/core/mission.mjs";
import { addProjectRule, addProjectRuleAsync, loadProjectRules, removeProjectRule, rulesPath } from "../src/core/rules.mjs";
import { checkDirection, configureAnalyzer, decide, getState, setIntent } from "../src/core/service.mjs";
import { saveState } from "../src/core/storage.mjs";
import { defaultState } from "../src/core/state.mjs";
import { createHoopServer } from "../src/server.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repoRoot, "bin", "hoop.mjs");

function tempWorkspace(t, prefix = "hoop-rules-") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("project rules persist in .hoop/rules.json with 0600 mode, deduplication, bounds, and concurrent locking", async (t) => {
  const root = tempWorkspace(t);

  const first = addProjectRule(root, "Keep zero runtime dependencies.", "human");
  assert.equal(first.added, true);
  assert.equal(first.rules.length, 1);

  const file = rulesPath(root);
  assert.equal(fs.existsSync(file), true);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }

  // Case-insensitive deduplication preserves stable ID.
  const dup = addProjectRule(root, "  keep zero runtime dependencies.  ", "cli");
  assert.equal(dup.added, false);
  assert.equal(dup.rule.id, first.rule.id);
  assert.equal(dup.rules.length, 1);

  // Text capped at 280 chars and secrets redacted.
  const longRule = addProjectRule(root, "sk-" + "a".repeat(24) + " " + "r".repeat(400), "ui");
  assert.ok(longRule.rule.text.length <= 280);
  assert.match(longRule.rule.text, /\[密钥已隐藏\]/);

  // Deletion removes rule immediately.
  const removed = removeProjectRule(root, longRule.rule.id);
  assert.equal(removed.ok, true);
  assert.equal(loadProjectRules(root).length, 1);

  // Concurrent async writes preserve all entries without file corruption.
  await Promise.all(
    Array.from({ length: 20 }, (_, i) => addProjectRuleAsync(root, `Concurrent project invariant #${i}`, "concurrent"))
  );
  const afterConcurrent = loadProjectRules(root);
  assert.equal(afterConcurrent.length, 21);

  // 40-rule cap is enforced.
  for (let i = 0; i < 30; i++) addProjectRule(root, `Extra cap rule #${i}`, "cap");
  assert.equal(loadProjectRules(root).length, 40);
});

test("legacy per-session memory.rules migrate into .hoop/rules.json on first read", (t) => {
  const root = tempWorkspace(t);
  const legacyState = defaultState(root);
  legacyState.session.id = "old-session";
  legacyState.memory.rules = [
    { id: "rule_legacy1", text: "Never add separate navigation.", source: "human-decision", createdAt: "2026-01-01T00:00:00.000Z" }
  ];
  saveState(legacyState, root, "old-session");
  assert.equal(fs.existsSync(rulesPath(root)), false);

  // First read from a brand-new session migrates legacy rules to .hoop/rules.json.
  const fresh = getState(root, "new-session");
  assert.equal(fs.existsSync(rulesPath(root)), true);
  assert.equal(fresh.memory.rules.length, 1);
  assert.equal(fresh.memory.rules[0].text, "Never add separate navigation.");
});

test("retainRule is strictly opt-in and shared across sessions in getState, missionContext, and analyzeDirection", async (t) => {
  const root = tempWorkspace(t);
  const previousKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => {
    if (previousKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousKey;
  });

  // 1) Unchecked stay does NOT create .hoop/rules.json.
  setIntent(root, "Keep excerpts peer-level.", { sessionId: "session-a" });
  const fork1 = await checkDirection(root, { direction: "Build separate subsystem", impact: "high", reversibility: "hard" }, "session-a");
  decide(root, "stay", "Keep excerpts peer-level.", "session-a", { decisionId: fork1.state.pendingDecision.id });
  assert.equal(fs.existsSync(rulesPath(root)), false);

  // 2) Opt-in stay with retainRule: true persists to .hoop/rules.json.
  const fork2 = await checkDirection(root, { direction: "Build another subsystem", impact: "high", reversibility: "hard" }, "session-a");
  decide(root, "stay", "Always keep notes peer-level.", "session-a", { decisionId: fork2.state.pendingDecision.id, retainRule: true });
  assert.equal(fs.existsSync(rulesPath(root)), true);

  // 3) Brand-new session sees the rule in getState, missionContext, and analyzeDirection.
  const sessionB = setIntent(root, "Add tagging support.", { sessionId: "session-b", newTask: true });
  assert.equal(sessionB.memory.rules.length, 1);
  assert.match(missionContext(sessionB), /Always keep notes peer-level\./);

  let sentPacket;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    sentPacket = JSON.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")).messages[1].content);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 0.95, confidence: 0.9, impact: "low", reason: "OK" }) } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await configureAnalyzer(root, { mode: "model", model: "rules-test", endpoint: `http://127.0.0.1:${server.address().port}` });

  await checkDirection(root, { direction: "Add inline tags on existing notes." }, "session-b");
  assert.deepEqual(sentPacket.retained_human_rules, ["Always keep notes peer-level."]);
});

test("HTTP /api/rules endpoints enforce guards and support list, add, and delete", async (t) => {
  const root = tempWorkspace(t);
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const initial = await fetch(`${base}/api/rules`).then((r) => r.json());
  assert.deepEqual(initial.rules, []);

  // Cross-origin blocked.
  const cross = await fetch(`${base}/api/rules`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example" },
    body: JSON.stringify({ text: "Blocked rule" })
  });
  assert.equal(cross.status, 403);

  // Add rule.
  const created = await fetch(`${base}/api/rules`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hoop-project": encodeURIComponent(root) },
    body: JSON.stringify({ text: "No external runtime npm dependencies." })
  }).then((r) => r.json());
  assert.equal(created.added, true);
  assert.equal(created.rules.length, 1);

  // Project mismatch on DELETE blocked with 409.
  const wrongProject = await fetch(`${base}/api/rules/${encodeURIComponent(created.rule.id)}`, {
    method: "DELETE",
    headers: { "x-hoop-project": encodeURIComponent("/wrong/project") }
  });
  assert.equal(wrongProject.status, 409);

  // Delete rule.
  const deleted = await fetch(`${base}/api/rules/${encodeURIComponent(created.rule.id)}`, {
    method: "DELETE",
    headers: { "x-hoop-project": encodeURIComponent(root) }
  });
  assert.equal(deleted.status, 200);
  const after = await fetch(`${base}/api/rules`).then((r) => r.json());
  assert.deepEqual(after.rules, []);
});

test("CLI hoop rules and hoop decide --retain-rule manage project rules", async (t) => {
  const root = tempWorkspace(t);
  const runCli = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, "--project", root], { encoding: "utf8" }));

  const added = runCli("rules", "add", "Keep CLI zero-dependency.");
  assert.equal(added.added, true);
  assert.equal(runCli("rules", "list").rules.length, 1);

  const removed = runCli("rules", "remove", added.rule.id);
  assert.equal(removed.ok, true);
  assert.equal(runCli("rules", "list").rules.length, 0);

  // Test hoop decide --retain-rule
  setIntent(root, "Keep single flat layout.", { sessionId: "cli-sess" });
  await checkDirection(root, { direction: "Add multi-level sidebar", impact: "high", reversibility: "hard" }, "cli-sess");
  const decided = runCli("decide", "stay", "--session", "cli-sess", "--note", "Keep single flat layout.", "--retain-rule");
  assert.equal(decided.ok, true);
  assert.deepEqual(runCli("rules", "list").rules.map((r) => r.text), ["Keep single flat layout."]);
});

test("MCP hoop_record_decision with retain_rule persists rule across sessions", async (t) => {
  const root = tempWorkspace(t);
  const child = spawn(process.execPath, [cli, "mcp"], {
    cwd: root,
    env: { ...process.env, HOOP_PROJECT_DIR: root },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(() => child.kill());

  const output = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) if (line.trim()) output.push(JSON.parse(line));
  });

  const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  const waitForId = (id) => new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const found = output.find((item) => item.id === id);
      if (found) { clearInterval(timer); resolve(found); }
      else if (Date.now() - started > 3000) { clearInterval(timer); reject(new Error(`Timed out waiting for id ${id}`)); }
    }, 20);
  });

  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const toolsRes = await waitForId(2);
  const recordTool = toolsRes.result.tools.find((tool) => tool.name === "hoop_record_decision");
  assert.equal(recordTool.inputSchema.properties.retain_rule.type, "boolean");

  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "hoop_capture_intent", arguments: { prompt: "Never use ORM.", new_task: true, session_id: "mcp-a" } } });
  await waitForId(3);
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "hoop_check_direction", arguments: { direction: "Introduce Prisma ORM.", impact: "high", reversibility: "hard", session_id: "mcp-a" } } });
  const checkRes = await waitForId(4);
  const decisionId = JSON.parse(checkRes.result.content[0].text).decision_id;

  send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "hoop_record_decision", arguments: { action: "stay", note: "Never use ORM.", decision_id: decisionId, retain_rule: true, session_id: "mcp-a" } } });
  await waitForId(5);

  // New session reads shared project_rules via hoop_get_state.
  send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "hoop_get_state", arguments: { session_id: "mcp-b" } } });
  const stateRes = await waitForId(6);
  const parsedState = JSON.parse(stateRes.result.content[0].text);
  assert.deepEqual(parsedState.project_rules, ["Never use ORM."]);
});
