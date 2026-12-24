import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer, startServer } from "../src/server.mjs";
import { getCompanion, writeCompanion } from "../src/core/companion.mjs";
import { checkDirection, getState, setIntent } from "../src/core/service.mjs";

test("companion keeps the selected task and rejects stale or cross-site decisions", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-server-")));
  fs.mkdirSync(path.join(root, ".hoop"));
  fs.writeFileSync(path.join(root, ".hoop", "observer.json"), JSON.stringify({ enabled: true }));
  const { server } = createHoopServer({ projectDir: root, needsSelection: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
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

async function occupyPort(port, host = "127.0.0.1") {
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(port, host, resolve);
  });
  return {
    port: blocker.address().port,
    close: () => new Promise((resolve) => blocker.close(resolve))
  };
}

test("startServer rejects with actionable EADDRINUSE when explicit port is occupied", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-explicit-port-"));
  const blocker = await occupyPort(0);
  t.after(async () => {
    await blocker.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  await assert.rejects(
    startServer({ projectDir: root, port: blocker.port, host: "127.0.0.1" }),
    (error) => {
      assert.equal(error.code, "EADDRINUSE");
      assert.match(error.message, new RegExp(`Port ${blocker.port} is already in use`));
      return true;
    }
  );
});

test("startServer falls back to ephemeral port when default port 4317 is busy", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-fallback-port-"));
  const previousPort = process.env.HOOP_PORT;
  delete process.env.HOOP_PORT;
  let blocker = null;
  try {
    blocker = await occupyPort(4317);
  } catch (error) {
    if (error?.code !== "EADDRINUSE") throw error;
  }

  let started = null;
  t.after(async () => {
    if (previousPort !== undefined) process.env.HOOP_PORT = previousPort;
    if (started?.server?.listening) {
      started.server.closeAllConnections?.();
      await new Promise((resolve) => started.server.close(resolve));
    }
    if (blocker) await blocker.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  started = await startServer({ projectDir: root, host: "127.0.0.1", surface: "overlay" });
  assert.equal(started.reused, false);
  assert.equal(started.fallbackFromPort, 4317);
  assert.notEqual(started.port, 4317);
  assert.equal(started.url, `http://127.0.0.1:${started.port}`);
  assert.equal(getCompanion(root)?.url, started.url);
  const response = await fetch(`${started.url}/api/state`);
  assert.equal(response.status, 200);
});

test("startServer reuses active companion URL for the same project when default port 4317 is busy", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-reuse-companion-"));
  const previousPort = process.env.HOOP_PORT;
  delete process.env.HOOP_PORT;
  let blocker = null;
  try {
    blocker = await occupyPort(4317);
  } catch (error) {
    if (error?.code !== "EADDRINUSE") throw error;
  }

  t.after(async () => {
    if (previousPort !== undefined) process.env.HOOP_PORT = previousPort;
    if (blocker) await blocker.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const existingUrl = "http://127.0.0.1:4317";
  writeCompanion(root, { url: existingUrl, surface: "overlay" });

  const started = await startServer({ projectDir: root, host: "127.0.0.1", surface: "overlay" });
  assert.equal(started.reused, true);
  assert.equal(started.server, null);
  assert.equal(started.url, existingUrl);
});
