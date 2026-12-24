import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAdapterRegistry, defaultRegistry } from "../src/integrations/registry.mjs";
import { createCompositeObserver } from "../src/integrations/composite-observer.mjs";
import { createHoopServer } from "../src/server.mjs";
import { getState, setIntent } from "../src/core/service.mjs";

function workspace(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-registry-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

async function eventually(predicate) {
  for (let i = 0; i < 150; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail("state did not arrive");
}

test("adapter registry registers codex, claude, and generic adapters and validates custom adapters", async () => {
  assert.deepEqual(defaultRegistry.ids(), ["codex", "claude", "generic"]);
  assert.equal(defaultRegistry.isIndependentSource("codex-local"), true);
  assert.equal(defaultRegistry.isIndependentSource("claude-local"), true);
  assert.equal(defaultRegistry.isIndependentSource("mcp"), false);
  assert.equal(defaultRegistry.isIndependentSource(""), false);

  const customRegistry = createAdapterRegistry([]);
  assert.throws(() => customRegistry.register({ id: "bad" }), /label/);
  customRegistry.register({
    id: "pi",
    label: "Pi",
    capabilities: { localObserver: true, projectDiscovery: true, hooks: false, mcp: true, observationSources: ["pi-local"], steering: "mcp" },
    async discoverProjects() { return [{ name: "demo", path: "/tmp/demo" }]; },
    createObserver() { return null; },
    install() { return []; },
    uninstall() { return []; },
    doctor() { return { mcp: true }; }
  });
  assert.equal(customRegistry.isIndependentSource("pi-local"), true);
  const discovered = await customRegistry.discoverProjects();
  assert.deepEqual(discovered, [{ name: "demo", path: "/tmp/demo", hosts: ["pi"] }]);
});

test("composite observer isolates per-adapter errors and routes recheck to the owning adapter", async (t) => {
  const root = workspace(t);
  let recheckedBy = "";
  let healthyScans = 0;

  const brokenAdapter = {
    id: "broken",
    label: "Broken Host",
    capabilities: { localObserver: true, projectDiscovery: true, hooks: false, mcp: false, observationSources: ["broken-local"], steering: "manual" },
    async discoverProjects() { throw new Error("discovery exploded"); },
    createObserver() { throw new Error("init exploded"); },
    install() { return []; },
    uninstall() { return []; },
    doctor() { return { mcp: false }; }
  };

  const healthyAdapter = {
    id: "healthy",
    label: "Healthy Host",
    capabilities: { localObserver: true, projectDiscovery: true, hooks: false, mcp: false, observationSources: ["healthy-local"], steering: "manual" },
    async discoverProjects() { return [{ name: "proj", path: root }]; },
    createObserver() {
      let on = false;
      return {
        async scan() { healthyScans++; },
        recheck(sessionId) { recheckedBy = `healthy:${sessionId}`; return { ok: true }; },
        status: () => ({ enabled: on, available: true, sessions: 1, error: "" }),
        setEnabled(value) { on = Boolean(value); return this.status(); },
        close() {}
      };
    },
    install() { return []; },
    uninstall() { return []; },
    doctor() { return { mcp: false }; }
  };

  const registry = createAdapterRegistry([brokenAdapter, healthyAdapter]);
  const projects = await registry.discoverProjects();
  assert.deepEqual(projects, [{ name: "proj", path: root, hosts: ["healthy"] }]);

  const observer = createCompositeObserver(root, { registry });
  t.after(() => observer.close());
  observer.setEnabled(true);
  await observer.scan();

  const status = observer.status();
  assert.equal(status.enabled, true);
  assert.equal(status.available, true);
  assert.equal(status.sessions, 1);
  assert.equal(status.error, "", "a broken adapter must not poison top-level status when another adapter is healthy");
  assert.match(status.adapters.broken.error, /init exploded/);
  assert.equal(status.adapters.healthy.error, "");
  assert.ok(healthyScans >= 1);

  setIntent(root, "保留原方向。", { sessionId: "s1", host: "healthy" });
  const result = observer.recheck("s1");
  assert.deepEqual(result, { ok: true });
  assert.equal(recheckedBy, "healthy:s1");
});

test("server merges /api/projects across Codex and Claude, computes /api/sessions independence, and handles /api/integrations for codex/claude/generic", async (t) => {
  const root = workspace(t);
  const sharedProject = path.join(root, "shared-app");
  const claudeOnlyProject = path.join(root, "claude-only");
  fs.mkdirSync(sharedProject, { recursive: true });
  fs.mkdirSync(claudeOnlyProject, { recursive: true });

  // Codex session directory with sharedProject
  const codexSessions = path.join(root, "codex-sessions");
  const now = new Date();
  const codexDay = path.join(codexSessions, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0"));
  fs.mkdirSync(codexDay, { recursive: true });
  fs.writeFileSync(
    path.join(codexDay, "rollout-shared.jsonl"),
    JSON.stringify({ type: "session_meta", payload: { id: "codex-s1", cwd: sharedProject, source: "vscode" } }) + "\n" +
    JSON.stringify({ type: "response_item", timestamp: now.toISOString(), payload: { type: "message", role: "user", content: [{ type: "input_text", text: "不要改动首页布局。" }] } }) + "\n"
  );

  // Claude Code projects directory with sharedProject + claudeOnlyProject
  const claudeProjects = path.join(root, "claude-projects");
  fs.mkdirSync(path.join(claudeProjects, "-shared"), { recursive: true });
  fs.mkdirSync(path.join(claudeProjects, "-claude-only"), { recursive: true });
  fs.writeFileSync(
    path.join(claudeProjects, "-shared", "claude-s1.jsonl"),
    JSON.stringify({ type: "user", sessionId: "claude-s1", cwd: sharedProject, timestamp: now.toISOString(), message: { role: "user", content: "保持现有导航结构。" } }) + "\n"
  );
  fs.writeFileSync(
    path.join(claudeProjects, "-claude-only", "claude-s2.jsonl"),
    JSON.stringify({ type: "user", sessionId: "claude-s2", cwd: claudeOnlyProject, timestamp: now.toISOString(), message: { role: "user", content: "只修复登录验证。" } }) + "\n"
  );

  const { server } = createHoopServer({
    projectDir: sharedProject,
    observer: { sessionsRoot: codexSessions, claudeProjectsRoot: claudeProjects }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  // /api/projects merges and deduplicates with host tags
  const projects = await fetch(base + "/api/projects").then((r) => r.json());
  const shared = projects.find((p) => p.path === sharedProject);
  const claudeOnly = projects.find((p) => p.path === claudeOnlyProject);
  assert.ok(shared, "shared project must be discovered");
  assert.deepEqual(shared.hosts, ["codex", "claude"]);
  assert.ok(claudeOnly, "claude-only project must be discovered");
  assert.deepEqual(claudeOnly.hosts, ["claude"]);

  // Enable composite observer and verify both Codex and Claude sessions appear with accurate host and independent flags
  await post("/api/observer", { enabled: true });
  await eventually(() => getState(sharedProject, "codex-s1").mission.raw && getState(sharedProject, "claude-s1").mission.raw);
  setIntent(sharedProject, "通过 MCP 提交的任务。", { sessionId: "mcp-s1", host: "generic", source: "mcp" });

  const sessions = await fetch(base + "/api/sessions").then((r) => r.json());
  const codexSess = sessions.find((s) => s.id === "codex-s1");
  const claudeSess = sessions.find((s) => s.id === "claude-s1");
  const mcpSess = sessions.find((s) => s.id === "mcp-s1");
  assert.equal(codexSess.host, "codex");
  assert.equal(codexSess.independent, true);
  assert.equal(claudeSess.host, "claude");
  assert.equal(claudeSess.independent, true);
  assert.equal(mcpSess.host, "generic");
  assert.equal(mcpSess.independent, false);

  // /api/integrations supports codex, claude, and generic
  const genericInstall = await post("/api/integrations", { host: "generic", connected: true }).then((r) => r.json());
  assert.equal(genericInstall.generic.mcp, true);
  assert.equal(genericInstall.mcpConfig.transport, "stdio");
  assert.ok(genericInstall.snippets.generic.includes('"transport": "stdio"'));
  assert.equal(fs.existsSync(path.join(sharedProject, ".hoop", "mcp.json")), true);

  const claudeInstall = await post("/api/integrations", { host: "claude", connected: true }).then((r) => r.json());
  assert.equal(claudeInstall.claude.hooks, true);
  assert.equal(claudeInstall.claude.mcp, true);

  const codexInstall = await post("/api/integrations", { host: "codex", connected: true }).then((r) => r.json());
  assert.equal(codexInstall.codex.hooks, true);
  assert.equal(codexInstall.codex.mcp, true);

  const genericUninstall = await post("/api/integrations", { host: "generic", connected: false }).then((r) => r.json());
  assert.equal(genericUninstall.generic.mcp, false);
  assert.equal(fs.existsSync(path.join(sharedProject, ".hoop", "mcp.json")), false);

  const unsupported = await post("/api/integrations", { host: "unknown-host", connected: true });
  assert.equal(unsupported.status, 400);
});

test("Hoop starts and connects Generic MCP cleanly even when ~/.codex does not exist", async (t) => {
  const root = workspace(t);
  const { server } = createHoopServer({
    projectDir: root,
    observer: {
      sessionsRoot: path.join(root, "missing-codex"),
      claudeProjectsRoot: path.join(root, "missing-claude")
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = "http://127.0.0.1:" + server.address().port;

  const system = await fetch(base + "/api/system").then((r) => r.json());
  assert.equal(system.observer.available, false);
  assert.equal(system.observer.error, "");
  assert.equal(system.adapters.length, 3);
  assert.ok(system.integrations.mcpConfig.command);
});
