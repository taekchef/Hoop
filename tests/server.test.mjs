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

test("zero-config Demo Mode populates direction drift, comparison, and steering guidance via POST /api/demo", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-demo-")));
  const { server } = createHoopServer({ projectDir: root, needsSelection: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const html = await fetch(base).then((r) => r.text());
  assert.match(html, /id="startDemo"/);
  assert.match(html, /id="tryDemo"/);

  const demoRes = await post("/api/demo", {});
  assert.equal(demoRes.status, 200);
  const demo = await demoRes.json();
  assert.equal(demo.state.session.id, "demo");
  assert.equal(demo.state.observation.source, "demo");
  assert.equal(demo.state.status, "drift");
  assert.ok(demo.state.pendingDecision);
  assert.equal(demo.state.pendingDecision.evidence.length, 2);
  assert.ok(demo.state.pendingDecision.instructions.stay);
  assert.ok(demo.state.pendingDecision.instructions.compare);

  const visible = await fetch(base + "/api/state").then((r) => r.json());
  assert.equal(visible.session.id, "demo");
  assert.equal(visible.pendingDecision.id, demo.state.pendingDecision.id);

  const compare = await post("/api/decision", {
    session_id: "demo",
    action: "compare",
    decision_id: demo.state.pendingDecision.id
  }).then((r) => r.json());
  assert.equal(compare.result.ok, true);
  assert.equal(compare.result.action, "compare");
  assert.match(compare.result.guidance, /比较/);
  assert.equal(compare.state.lastDecision.delivery, "manual");
  assert.equal(compare.state.pendingDecision, null);

  const restarted = await post("/api/demo", {}).then((r) => r.json());
  assert.equal(restarted.state.status, "drift");
  assert.ok(restarted.state.pendingDecision);
  const stay = await post("/api/decision", {
    session_id: "demo",
    action: "stay",
    decision_id: restarted.state.pendingDecision.id
  }).then((r) => r.json());
  assert.equal(stay.result.ok, true);
  assert.match(stay.result.guidance, /原要求/);
});
