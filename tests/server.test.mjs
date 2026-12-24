import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, getState, setIntent } from "../src/core/service.mjs";
import { saveState, statePath } from "../src/core/storage.mjs";
import { defaultState } from "../src/core/state.mjs";

async function readSseEvents(reader, predicate, timeout = 3000) {
  const decoder = new TextDecoder();
  let buffer = "";
  const collected = [];
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timed out waiting for SSE event")), remaining))
    ]);
    if (next.done) break;
    buffer += decoder.decode(next.value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";
    for (const frame of frames) {
      if (!frame.trim()) continue;
      const lines = frame.split("\n");
      const eventLine = lines.find((l) => l.startsWith("event: "));
      const dataLine = lines.find((l) => l.startsWith("data: "));
      if (!dataLine) continue;
      collected.push({ event: eventLine ? eventLine.slice(7) : "message", data: JSON.parse(dataLine.slice(6)) });
      if (predicate(collected)) return collected;
    }
  }
  throw new Error(`Timed out waiting for SSE event (got ${collected.length} events)`);
}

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

test("server caches sessions with zero idle reads, pushes SSE system updates, watches external writes, and makes doctor opt-in", async (t) => {
  const rootA = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cache-a-")));
  const rootB = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cache-b-")));
  t.after(() => {
    fs.rmSync(rootA, { recursive: true, force: true });
    fs.rmSync(rootB, { recursive: true, force: true });
  });

  // Seed 10 sessions in rootA and 1 in rootB before starting the server
  for (let i = 0; i < 10; i++) {
    const s = defaultState(rootA);
    s.session.id = `seed-${i}`;
    s.mission.raw = `Keep feature ${i} simple.`;
    s.mission.summary = `Feature ${i}`;
    saveState(s, rootA, s.session.id);
  }
  const bState = defaultState(rootB);
  bState.session.id = "b-only";
  bState.mission.raw = "Project B task.";
  bState.mission.summary = "Project B";
  saveState(bState, rootB, "b-only");

  const { server } = createHoopServer({ projectDir: rootA });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    server.closeAllConnections?.();
    if (server.listening) await new Promise((r) => server.close(r));
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  // 1. Default GET /api/system omits integrations; ?integrations=1 and GET /api/integrations return doctor()
  const sysDefault = await fetch(base + "/api/system").then((r) => r.json());
  assert.equal(sysDefault.integrations, undefined, "default /api/system must omit integrations");
  const sysWithInt = await fetch(base + "/api/system?integrations=1").then((r) => r.json());
  assert.ok(sysWithInt.integrations && typeof sysWithInt.integrations === "object");
  const intOnly = await fetch(base + "/api/integrations").then((r) => r.json());
  assert.ok(intOnly && typeof intOnly === "object");

  // 2. Zero fs.readFileSync calls while idle
  const readSpy = t.mock.method(fs, "readFileSync");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(readSpy.mock.callCount(), 0, "idle server must perform zero fs.readFileSync calls");
  readSpy.mock.restore();

  // 3. Connecting to /events delivers initial state + named system event without integrations
  const stream = await fetch(base + "/events");
  const reader = stream.body.getReader();
  t.after(() => reader.cancel().catch(() => {}));
  const initialEvents = await readSseEvents(reader, (evts) => evts.some((e) => e.event === "message") && evts.some((e) => e.event === "system"));
  const initialSystem = initialEvents.find((e) => e.event === "system").data;
  assert.equal(initialSystem.project.path, rootA);
  assert.equal(initialSystem.integrations, undefined);

  // 4. External saveState write reaches connected SSE clients via fs.watch
  const external = defaultState(rootA);
  external.session.id = "ext-session";
  external.mission.raw = "External MCP task.";
  external.mission.summary = "External MCP";
  external.status = "fork";
  external.pendingDecision = { id: "dec-ext-1", kind: "fork", humanDirection: "Keep", agentDirection: "Change", reasons: ["Conflict"] };
  saveState(external, rootA, "ext-session");

  const extEvents = await readSseEvents(reader, (evts) =>
    evts.some((e) => e.event === "message" && e.data.session?.id === "ext-session") &&
    evts.some((e) => e.event === "system" && e.data.selection?.pending === 1)
  );
  assert.ok(extEvents.some((e) => e.event === "system" && e.data.selection.pending === 1));

  // 5. Deleting an external session file removes it from cache
  fs.unlinkSync(statePath(rootA, "ext-session"));
  await readSseEvents(reader, (evts) => evts.some((e) => e.event === "system" && e.data.selection?.pending === 0));
  const sessionsAfterDelete = await fetch(base + "/api/sessions").then((r) => r.json());
  assert.equal(sessionsAfterDelete.some((s) => s.id === "ext-session"), false);

  // 6. Switching projects updates watcher, cache, and pushes SSE state + system
  await post("/api/project", { path: rootB });
  const switchedEvents = await readSseEvents(reader, (evts) =>
    evts.some((e) => e.event === "message" && e.data.session?.id === "b-only") &&
    evts.some((e) => e.event === "system" && e.data.project?.path === rootB)
  );
  assert.ok(switchedEvents.some((e) => e.event === "system" && e.data.project.path === rootB));
});
