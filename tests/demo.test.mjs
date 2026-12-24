import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createHoopServer, startServer } from "../src/server.mjs";
import { defaultState } from "../src/core/state.mjs";
import { companionStatus } from "../public/status.js";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("demo mode starts isolated in tmpdir, creates no project .hoop/, and cleans up on close", async (t) => {
  const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-demo-proj-")));
  const missingSessions = path.join(projectDir, "no-codex-sessions");
  const started = await startServer({
    port: 0,
    host: "127.0.0.1",
    projectDir,
    surface: "demo",
    demo: true,
    observer: { sessionsRoot: missingSessions }
  });
  let demoDir = "";
  t.after(() => {
    started.server.closeAllConnections();
    started.server.close();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const system = await fetch(started.url + "/api/system").then((r) => r.json());
  assert.equal(system.demo.active, true);
  assert.equal(system.demo.stepIndex, 0);
  assert.equal(system.observer.available, false);
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop")), false, "demo mode must not create .hoop/ in target project");

  demoDir = system.project.path;
  assert.notEqual(demoDir, projectDir);
  assert.equal(fs.existsSync(demoDir), true);

  const state = await fetch(started.url + "/api/state").then((r) => r.json());
  assert.equal(state.status, "aligned");
  assert.equal(state.pendingDecision, null);

  await new Promise((resolve) => {
    started.server.closeAllConnections();
    started.server.close(resolve);
  });
  assert.equal(fs.existsSync(demoDir), false, "ephemeral demo directory must be removed on server close");
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop")), false);
});

test("demo lifecycle walks aligned -> fork -> stay -> drift -> compare -> fork -> ignore -> exit and enforces security guards", async (t) => {
  const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-demo-flow-")));
  const missingSessions = path.join(projectDir, "no-codex-sessions");
  const { server } = createHoopServer({
    projectDir,
    observer: { sessionsRoot: missingSessions }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body = {}, extraHeaders = {}) => fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body)
  });

  // Security guards on demo endpoints
  for (const route of ["/api/demo/start", "/api/demo/step", "/api/demo/exit"]) {
    const crossOrigin = await post(route, {}, { origin: "https://unrelated.example" });
    assert.equal(crossOrigin.status, 403, `${route} must reject cross-origin requests`);
    const crossSite = await post(route, {}, { "sec-fetch-site": "cross-site" });
    assert.equal(crossSite.status, 403, `${route} must reject cross-site requests`);
  }

  // Initially inactive
  const initialSystem = await fetch(base + "/api/system").then((r) => r.json());
  assert.equal(initialSystem.demo.active, false);
  assert.equal(initialSystem.observer.available, false);

  // Start demo -> aligned
  const started = await post("/api/demo/start").then((r) => r.json());
  assert.equal(started.demo.active, true);
  assert.equal(started.state.status, "aligned");
  assert.equal(started.state.pendingDecision, null);

  const activeSystem = await fetch(base + "/api/system").then((r) => r.json());
  const demoDir = activeSystem.project.path;
  assert.notEqual(demoDir, projectDir);
  assert.equal(fs.existsSync(demoDir), true);

  // Step 1 -> fork (excerpt-notebook-zh.json)
  const step1 = await post("/api/demo/step").then((r) => r.json());
  assert.equal(step1.state.status, "fork");
  assert.ok(step1.state.pendingDecision?.id);
  assert.ok(step1.state.pendingDecision.humanDirection);
  assert.ok(step1.state.pendingDecision.agentDirection);

  // Decide stay -> resolved with copyable guidance
  const stayRes = await post("/api/decision", {
    action: "stay",
    decision_id: step1.state.pendingDecision.id
  }).then((r) => r.json());
  assert.equal(stayRes.result.ok, true);
  assert.equal(stayRes.state.status, "resolved");
  assert.equal(stayRes.state.pendingDecision, null);
  assert.ok(stayRes.result.guidance.length > 0);
  assert.equal(stayRes.state.lastDecision.guidance, stayRes.result.guidance);

  // Step 2 -> drift (hoop-heavy-dashboard.json)
  const step2 = await post("/api/demo/step").then((r) => r.json());
  assert.equal(step2.state.status, "drift");
  assert.ok(step2.state.pendingDecision?.id);

  // Decide compare -> resolved with guidance
  const compareRes = await post("/api/decision", {
    action: "compare",
    decision_id: step2.state.pendingDecision.id
  }).then((r) => r.json());
  assert.equal(compareRes.result.ok, true);
  assert.equal(compareRes.state.status, "resolved");
  assert.ok(compareRes.result.guidance.length > 0);

  // Step 3 -> fork (excerpt-notebook.json)
  const step3 = await post("/api/demo/step").then((r) => r.json());
  assert.equal(step3.state.status, "fork");

  // Decide ignore -> resolved with empty guidance
  const ignoreRes = await post("/api/decision", {
    action: "ignore",
    decision_id: step3.state.pendingDecision.id
  }).then((r) => r.json());
  assert.equal(ignoreRes.result.ok, true);
  assert.equal(ignoreRes.state.status, "resolved");
  assert.equal(ignoreRes.result.guidance, "");

  // Exit demo -> cleans up ephemeral temp dir and restores clean setup state
  const exited = await post("/api/demo/exit").then((r) => r.json());
  assert.equal(exited.demo.active, false);
  assert.equal(exited.state.mission.raw, "");
  assert.equal(fs.existsSync(demoDir), false, "ephemeral demo directory must be removed on exit");
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop")), false, "real project must remain untouched");

  const restoredSystem = await fetch(base + "/api/system").then((r) => r.json());
  assert.equal(restoredSystem.demo.active, false);
  assert.equal(restoredSystem.project.path, projectDir);
});

test("replay --dry-run validates all 10 fixtures offline with exit 0 while live replay still exits 2", async (t) => {
  const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-replay-")));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  const env = { ...process.env, HOOP_PROJECT_DIR: projectDir, HOOP_ANALYZER_API_KEY: "" };

  const dryRun = await execFileAsync(process.execPath, [path.join(repoRoot, "scripts/replay.mjs"), "--dry-run"], { env });
  assert.match(dryRun.stdout, /10\/10 离线示例校验通过/);
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop")), false);

  await assert.rejects(
    execFileAsync(process.execPath, [path.join(repoRoot, "scripts/replay.mjs")], { env }),
    (error) => error.code === 2
  );
});

test("CLI `hoop demo --no-open --port 0` serves isolated demo mode without touching project .hoop/", async (t) => {
  const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cli-demo-")));
  const child = spawn(
    process.execPath,
    [path.join(repoRoot, "bin/hoop.mjs"), "demo", "--no-open", "--port", "0", "--project", projectDir],
    { env: { ...process.env, HOOP_ANALYZER_API_KEY: "", CODEX_HOME: path.join(projectDir, "no-codex") }, stdio: ["ignore", "pipe", "pipe"] }
  );
  t.after(() => {
    if (!child.killed) child.kill("SIGTERM");
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const url = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for demo server URL. Output: ${output}`)), 5000);
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`CLI exited early with ${code}: ${output}`)); });
  });

  const system = await fetch(url + "/api/system").then((r) => r.json());
  assert.equal(system.demo.active, true);
  assert.equal(system.observer.available, false);
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop")), false);

  const exitCode = await new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill("SIGTERM");
  });
  assert.equal(exitCode, 0);
  assert.equal(fs.existsSync(system.project.path), false, "CLI demo temp dir should be cleaned up on SIGTERM");
});

test("companionStatus maps demo mode states without requiring an API key", () => {
  const state = defaultState("/tmp/hoop-demo-status");
  state.mission.raw = "Keep architecture light.";
  state.observation.source = "demo-fixture";
  state.status = "aligned";
  state.alignment.score = 0.94;
  const system = { observer: { enabled: false, error: "" }, demo: { active: true } };
  const config = { mode: "host-assisted", hasApiKey: false };

  assert.equal(companionStatus(state, system, config, true).ring, "aligned");

  state.pendingDecision = { kind: "fork" };
  assert.equal(companionStatus(state, system, config, true).ring, "fork");

  state.pendingDecision = null;
  state.status = "resolved";
  state.trajectory.updatedAt = "2026-09-06T00:00:00Z";
  state.lastDecision = { id: "d1", action: "stay", delivery: "pending", guidance: "Stay with original request", at: "2026-09-06T00:00:01Z" };
  const resolved = companionStatus(state, system, config, true);
  assert.equal(resolved.ring, "resolved");
  assert.ok(resolved.receipt);
});
