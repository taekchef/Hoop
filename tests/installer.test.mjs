import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { doctor, install, uninstall } from "../src/integrations/install.mjs";
import { quoteShell } from "../src/core/utils.mjs";

test("installer adds and removes Codex and Claude integrations without losing existing settings", (t) => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-install-"));
  const projectDir = path.join(temporaryRoot, "Project With Spaces");
  fs.mkdirSync(projectDir, { recursive: true });
  t.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(projectDir, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".codex", "config.toml"), "model = \"gpt-5\"\n", "utf8");
  fs.mkdirSync(path.join(projectDir, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }), "utf8");

  const changed = install("all", projectDir);
  assert.ok(changed.includes(path.join(".codex", "hooks.json")));
  assert.ok(changed.includes(".mcp.json"));
  const report = doctor(projectDir);
  assert.equal(report.codex.hooks, true);
  assert.equal(report.codex.mcp, true);
  assert.equal(report.claude.hooks, true);
  assert.equal(report.claude.mcp, true);
  assert.equal(report.generic.mcp, true);
  assert.match(fs.readFileSync(path.join(projectDir, ".codex", "config.toml"), "utf8"), /model = "gpt-5"/);
  const codexConfig = fs.readFileSync(path.join(projectDir, ".codex", "config.toml"), "utf8");
  assert.match(codexConfig, /"--project"/);
  assert.ok(codexConfig.includes(JSON.stringify(projectDir)));
  const codexHooks = JSON.parse(fs.readFileSync(path.join(projectDir, ".codex", "hooks.json"), "utf8"));
  const codexHookCommand = codexHooks.hooks.UserPromptSubmit[0].hooks[0].command;
  assert.match(codexHookCommand, /--project/);
  assert.ok(codexHookCommand.includes(projectDir));
  const claude = JSON.parse(fs.readFileSync(path.join(projectDir, ".claude", "settings.json"), "utf8"));
  assert.deepEqual(claude.permissions, { allow: ["Read"] });
  const claudeHookCommand = claude.hooks.UserPromptSubmit[0].hooks[0].command;
  assert.match(claudeHookCommand, /--host claude/);
  assert.ok(claudeHookCommand.includes(projectDir));
  if (process.platform === "win32") {
    assert.ok(!codexHookCommand.includes("'"), "Windows hook commands must not use POSIX single quotes");
    assert.ok(!claudeHookCommand.includes("'"), "Windows hook commands must not use POSIX single quotes");
  }
  const claudeMcp = JSON.parse(fs.readFileSync(path.join(projectDir, ".mcp.json"), "utf8"));
  assert.deepEqual(claudeMcp.mcpServers.hoop.args.slice(-2), ["--project", projectDir]);

  uninstall("all", projectDir);
  const after = doctor(projectDir);
  assert.equal(after.codex.hooks, false);
  assert.equal(after.codex.mcp, false);
  assert.equal(after.claude.hooks, false);
  assert.equal(after.claude.mcp, false);
  assert.equal(after.generic.mcp, false);
});

test("installer preserves unrelated MCP servers that already use the Hoop name", (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-conflict-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  fs.mkdirSync(path.join(projectDir, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".codex", "config.toml"),
    '[mcp_servers.hoop]\ncommand = "some-other-tool"\nargs = []\n',
    "utf8"
  );
  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({ mcpServers: { hoop: { type: "stdio", command: "other", args: ["server"] } } }, null, 2),
    "utf8"
  );

  install("all", projectDir);

  const codexConfig = fs.readFileSync(path.join(projectDir, ".codex", "config.toml"), "utf8");
  assert.match(codexConfig, /\[mcp_servers\.hoop\]/);
  assert.match(codexConfig, /command = "some-other-tool"/);
  assert.match(codexConfig, /\[mcp_servers\.hoop_agent_loop\]/);

  const claudeMcp = JSON.parse(fs.readFileSync(path.join(projectDir, ".mcp.json"), "utf8"));
  assert.equal(claudeMcp.mcpServers.hoop.command, "other");
  assert.ok(claudeMcp.mcpServers["hoop-agent-loop"]);

  uninstall("all", projectDir);

  const afterCodex = fs.readFileSync(path.join(projectDir, ".codex", "config.toml"), "utf8");
  assert.match(afterCodex, /\[mcp_servers\.hoop\]/);
  assert.doesNotMatch(afterCodex, /hoop_agent_loop/);
  const afterClaude = JSON.parse(fs.readFileSync(path.join(projectDir, ".mcp.json"), "utf8"));
  assert.deepEqual(afterClaude.mcpServers, {
    hoop: { type: "stdio", command: "other", args: ["server"] }
  });
});

test("quoteShell formats POSIX and Windows cmd.exe arguments safely", () => {
  // POSIX (linux / darwin)
  assert.equal(quoteShell("/usr/local/bin/node", "linux"), "/usr/local/bin/node");
  assert.equal(quoteShell("/Users/dev/My Project", "darwin"), "'/Users/dev/My Project'");
  assert.equal(quoteShell("it's a test", "linux"), `'it'"'"'s a test'`);
  assert.equal(quoteShell("", "linux"), "''");

  // Windows (win32)
  assert.equal(quoteShell("node", "win32"), "node");
  assert.equal(quoteShell("C:\\Program Files\\nodejs\\node.exe", "win32"), '"C:\\Program Files\\nodejs\\node.exe"');
  assert.equal(quoteShell("C:\\Users\\dev\\My Project\\", "win32"), '"C:\\Users\\dev\\My Project\\\\"');
  assert.equal(quoteShell('say "hello"', "win32"), '"say \\"hello\\""');
  assert.equal(quoteShell('path\\with\\"quote', "win32"), '"path\\with\\\\\\"quote"');
  assert.equal(quoteShell("a&b|c", "win32"), '"a&b|c"');
  assert.equal(quoteShell("", "win32"), '""');
});
