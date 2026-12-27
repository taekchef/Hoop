import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";
import {
  SLASH_COMMANDS,
  buildDemoContext,
  completeSlashCommand,
  filterSlashCommands,
  isSlashQuery,
  moveSelection,
  parseUnifiedDiff
} from "../public/palette.js";

test("slash commands filter, autocomplete with Tab, and wrap keyboard navigation", () => {
  assert.equal(isSlashQuery("/diff"), true);
  assert.equal(isSlashQuery("  /set"), true);
  assert.equal(isSlashQuery("不要引入数据库"), false);

  assert.equal(filterSlashCommands("/").length, SLASH_COMMANDS.length);
  assert.deepEqual(filterSlashCommands("/d").map((c) => c.command), ["/diff"]);
  assert.deepEqual(filterSlashCommands("/set").map((c) => c.command), ["/settings"]);
  assert.deepEqual(filterSlashCommands("/p").map((c) => c.command), ["/project"]);
  assert.equal(filterSlashCommands("/c")[0].command, "/clear");
  assert.equal(completeSlashCommand("/c"), "/clear");

  assert.equal(completeSlashCommand("/di"), "/diff");
  assert.equal(completeSlashCommand("/pr"), "/project");
  assert.equal(completeSlashCommand("plain text"), null);

  assert.equal(moveSelection(0, 1, 5), 1);
  assert.equal(moveSelection(4, 1, 5), 0);
  assert.equal(moveSelection(0, -1, 5), 4);
  assert.equal(moveSelection(-1, 1, 3), 0);
  assert.equal(moveSelection(0, 1, 0), -1);
});

test("unified diff parser classifies files, hunks, additions, deletions, and line numbers", () => {
  const demo = buildDemoContext();
  const parsed = parseUnifiedDiff(demo.diff.diff);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].path, "src/storage/notebook-store.mjs");
  assert.ok(parsed[0].additions > 0);
  assert.ok(parsed[0].deletions > 0);
  assert.ok(parsed[0].lines.some((l) => l.type === "hunk" && l.text.startsWith("@@")));
  assert.ok(parsed[0].lines.some((l) => l.type === "add" && l.text.includes("SQLitePool")));
  assert.ok(parsed[0].lines.some((l) => l.type === "del" && l.text.includes("notes.json")));
  assert.equal(parsed[1].path, "package.json");
  assert.deepEqual(parseUnifiedDiff(""), []);
});

test("server exposes /api/diff and enriched /api/sessions metadata for command palette preview", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-palette-")));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@hoop.local"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Hoop Test"], { cwd: root });
  fs.writeFileSync(path.join(root, "store.js"), "export const storage = 'json';\n");
  execFileSync("git", ["add", "store.js"], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
  fs.writeFileSync(path.join(root, "store.js"), "export const storage = 'sqlite';\n");

  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  setIntent(root, "保持纯本地 JSON 存储，不要引入数据库。", { sessionId: "s1" });
  await checkDirection(root, { direction: "新增 SQLite 数据库表", impact: "high", reversibility: "hard" }, "s1");

  const diffRes = await fetch(`${base}/api/diff`).then((r) => r.json());
  assert.ok(diffRes.branch.length > 0);
  assert.equal(diffRes.files.length, 1);
  assert.equal(diffRes.files[0].path, "store.js");
  assert.match(diffRes.diff, /\+export const storage = 'sqlite';/);
  assert.match(diffRes.constraint, /保持纯本地 JSON 存储/);

  const sessions = await fetch(`${base}/api/sessions`).then((r) => r.json());
  assert.equal(sessions.length, 1);
  assert.match(sessions[0].mission, /保持纯本地 JSON 存储/);
  assert.ok(sessions[0].pendingDecision);
});

test("macOS native companion registers global hotkeys, starts Zero-UI, and keeps NSVisualEffectView fallback", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /#import <Carbon\/Carbon\.h>/);
  assert.match(source, /RegisterEventHotKey\(kVK_Space,\s*optionKey/);
  assert.match(source, /RegisterEventHotKey\(kVK_ANSI_H,\s*cmdKey \| shiftKey/);
  assert.match(source, /@available\(macOS 26\.0, \*\)/);
  assert.match(source, /NSVisualEffectView/);
  assert.match(source, /kHoopPaletteWidth = 640\.0/);
  assert.match(source, /windowDidResignKey:/);
  assert.match(source, /addScriptMessageHandler:self name:@"hide"/);
  assert.match(source, /showDriftToastWithTitle:/);
});
