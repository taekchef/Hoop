import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, getState, setIntent } from "../src/core/service.mjs";

test("companion keeps the selected task and rejects stale or cross-site decisions", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-server-")));
  fs.mkdirSync(path.join(root, ".hoop"));
  fs.writeFileSync(path.join(root, ".hoop", "observer.json"), JSON.stringify({ enabled: true }));
  const { server } = createHoopServer({ projectDir: root, needsSelection: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const html = await fetch(base).then((r) => r.text());
  assert.match(html, /连接 Codex/);
  assert.doesNotMatch(html, /dailyLimit|每天最多/);
  assert.doesNotMatch(html, /sendPanel|data-host="claude"/);
  assert.doesNotMatch(html, /direction-icon|distanceValue|演示一次分叉/);
  assert.equal((await fetch(base + "/hoop-mark.svg")).status, 200);
  assert.equal((await fetch(base + "/overlay.js")).headers.get("cache-control"), "no-store");
  assert.equal((await fetch(base + "/api/system").then((r) => r.json())).observer.enabled, false, "a placeholder root must not resume observation from old settings");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, ".hoop", "observer.json"))).enabled, true, "setup must not overwrite existing observation preferences");
  for (const route of ["/api/observer", "/api/analyzer", "/api/analyzer/test"]) {
    assert.equal((await post(route, { enabled: true })).status, 400, "setup cannot use the placeholder project");
  }
  assert.equal((await post("/api/project", { path: root })).status, 200);
  assert.equal((await fetch(base + "/api/system").then((r) => r.json())).project.needsSelection, false);

  setIntent(root, "保留现有导航。", { sessionId: "a" });
  await post("/api/session", { session_id: "a" });
  setIntent(root, "不要引入数据库。", { sessionId: "b" });
  await checkDirection(root, { direction: "新增数据库", impact: "high", reversibility: "hard" }, "b");
  assert.equal((await fetch(base + "/api/state").then((r) => r.json())).session.id, "a");
  const a = await checkDirection(root, { direction: "新建独立导航", impact: "high", reversibility: "hard" }, "a");
  assert.equal((await post("/api/decision", { session_id: "a", action: "stay", decision_id: "stale" })).status, 409);
  const cross = await fetch(base + "/api/decision", { method: "POST", headers: { origin: "https://unrelated.example", "content-type": "application/json" }, body: JSON.stringify({ session_id: "a", action: "ignore" }) });
  assert.equal(cross.status, 403);
  assert.equal(getState(root, "a").pendingDecision.id, a.state.pendingDecision.id);
  const instruction = "请沿用现有导航。\n只调整当前页面。";
  const decided = await post("/api/decision", { session_id: "a", action: "compare", decision_id: a.state.pendingDecision.id, note: instruction }).then((r) => r.json());
  assert.equal(decided.result.guidance, instruction);
  assert.equal(decided.state.pendingDecision, null);
  assert.equal(decided.state.lastDecision.delivery, "pending");
  assert.ok(getState(root, "b").pendingDecision);
  await post("/api/session", { session_id: "" });
  assert.equal((await fetch(base + "/api/state").then((r) => r.json())).session.id, "b");
  assert.equal((await fetch(base + "/api/system").then((r) => r.json())).selection.automatic, true);
  fs.writeFileSync(path.join(root, ".hoop", "usage.json"), "damaged test record");
  const system = await fetch(base + "/api/system").then((r) => r.json());
  assert.equal(system.usage.available, false);
  assert.equal(system.project.path, root, "a usage error must not make project controls unavailable");
  assert.equal((await fetch(base + "/api/analyzer")).status, 200);
  await post("/api/mute", { session_id: "b", muted: true });
  const sessions = await fetch(base + "/api/sessions").then((r) => r.json());
  assert.equal(sessions.find((s) => s.id === "b").observing, false);
  assert.equal(sessions.find((s) => s.id === "a").observing, true);
  assert.equal((await fetch(base + "/api/state").then((r) => r.json())).session.id, "a");
  assert.equal((await post("/api/mute", { session_id: "missing", muted: true })).status, 400);
  assert.equal((await fetch(base + "/api/observer", { method: "POST", headers: { "content-type": "application/json", "x-hoop-project": encodeURIComponent("/another-project") }, body: JSON.stringify({ enabled: true }) })).status, 409);
});

test("server supports inline rule retention, stance switching, and DELETE /api/rules/:id with SSE broadcast", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-rules-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  setIntent(root, "摘录笔记应与普通笔记平级。", { sessionId: "s1" });
  await post("/api/session", { session_id: "s1" });

  // 1. Stay with custom note and retain_rule: true saves a rule and returns custom guidance
  const firstCheck = await checkDirection(root, { direction: "新建独立摘录子系统", impact: "high", reversibility: "hard" }, "s1");
  const stayRes = await post("/api/decision", {
    session_id: "s1",
    action: "stay",
    decision_id: firstCheck.state.pendingDecision.id,
    note: "保持与普通笔记平级，复用现有 Note 模型。",
    retain_rule: true
  });
  assert.equal(stayRes.status, 200);
  const stayPayload = await stayRes.json();
  assert.equal(stayPayload.result.guidance, "保持与普通笔记平级，复用现有 Note 模型。");
  assert.equal(stayPayload.state.memory.rules.length, 1);
  const rule1Id = stayPayload.state.memory.rules[0].id;

  // 2. Compare with custom note does not add a rule even if retain_rule is true
  const secondCheck = await checkDirection(root, { direction: "增加独立导航栏", impact: "high", reversibility: "hard" }, "s1");
  const compareRes = await post("/api/decision", {
    session_id: "s1",
    action: "compare",
    decision_id: secondCheck.state.pendingDecision.id,
    note: "先列出复用现有导航和独立导航的改动成本。",
    retain_rule: true
  });
  assert.equal(compareRes.status, 200);
  const comparePayload = await compareRes.json();
  assert.equal(comparePayload.result.guidance, "先列出复用现有导航和独立导航的改动成本。");
  assert.equal(comparePayload.state.memory.rules.length, 1);

  // Add a second rule so we can test both query and JSON body deletion
  const thirdCheck = await checkDirection(root, { direction: "改写独立排序体系", impact: "high", reversibility: "hard" }, "s1");
  const stayRes2 = await post("/api/decision", {
    session_id: "s1",
    action: "stay",
    decision_id: thirdCheck.state.pendingDecision.id,
    note: "不引入独立排序体系。",
    retain_rule: true
  });
  const rule2Id = (await stayRes2.json()).state.memory.rules[1].id;

  // 3. Stance update persists
  const stanceRes = await post("/api/stance", { session_id: "s1", stance: "question" });
  assert.equal(stanceRes.status, 200);
  assert.equal((await stanceRes.json()).stance, "question");
  assert.equal(getState(root, "s1").stance, "question");

  // 4. Connect SSE client and verify DELETE /api/rules/:id broadcasts and removes from disk
  const sseAbort = new AbortController();
  const sseRes = await fetch(base + "/events", { signal: sseAbort.signal });
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  const readEvent = async () => {
    let buffer = "";
    while (!buffer.includes("\n\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
    }
    const line = buffer.split("\n").find((l) => l.startsWith("data: "));
    return line ? JSON.parse(line.slice(6)) : null;
  };
  const initialSse = await readEvent();
  assert.equal(initialSse.memory.rules.length, 2);

  // Delete via query param
  const delRes1 = await fetch(`${base}/api/rules/${encodeURIComponent(rule1Id)}?session_id=s1`, { method: "DELETE" });
  assert.equal(delRes1.status, 200);
  const delState1 = await delRes1.json();
  assert.equal(delState1.memory.rules.length, 1);
  assert.equal(delState1.memory.rules[0].id, rule2Id);
  assert.equal(getState(root, "s1").memory.rules.length, 1);

  const afterDelSse = await readEvent();
  assert.equal(afterDelSse.memory.rules.length, 1);
  assert.equal(afterDelSse.memory.rules[0].id, rule2Id);

  // Delete via JSON body
  const delRes2 = await fetch(`${base}/api/rules/${encodeURIComponent(rule2Id)}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ session_id: "s1" })
  });
  assert.equal(delRes2.status, 200);
  assert.equal((await delRes2.json()).memory.rules.length, 0);
  assert.equal(getState(root, "s1").memory.rules.length, 0);

  sseAbort.abort();

  // 5. Unknown rule ID returns 404 with JSON error message
  const missingRes = await fetch(`${base}/api/rules/nonexistent-rule-id?session_id=s1`, { method: "DELETE" });
  assert.equal(missingRes.status, 404);
  const missingPayload = await missingRes.json();
  assert.ok(typeof missingPayload.error === "string" && missingPayload.error.length > 0);
});
