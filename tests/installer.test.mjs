import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { doctor, install, uninstall } from "../src/integrations/install.mjs";

test("installer adds and removes Codex and Claude integrations without losing existing settings", (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-install-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(projectDir, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".codex", "config.toml"), "model = \"gpt-5\"\n", "utf8");
  fs.mkdirSync(path.join(projectDir, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }), "utf8");

  const changed = install("all", projectDir);
  assert.ok(changed.includes(".codex/hooks.json"));
  assert.ok(changed.includes(".mcp.json"));
  const report = doctor(projectDir);
  assert.equal(report.codex.hooks, true);
  assert.equal(report.codex.mcp, true);
  assert.equal(report.claude.hooks, true);
  assert.equal(report.claude.mcp, true);
  assert.match(fs.readFileSync(path.join(projectDir, ".codex", "config.toml"), "utf8"), /model = "gpt-5"/);
  const claude = JSON.parse(fs.readFileSync(path.join(projectDir, ".claude", "settings.json"), "utf8"));
  assert.deepEqual(claude.permissions, { allow: ["Read"] });

  uninstall("all", projectDir);
  const after = doctor(projectDir);
  assert.equal(after.codex.mcp, false);
  assert.equal(after.claude.mcp, false);
});
