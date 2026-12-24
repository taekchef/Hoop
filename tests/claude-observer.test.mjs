import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  claudeEvent,
  createClaudeObserver,
  discoverClaudeProjects,
  ingestClaudeEvents,
  readClaudeEvents
} from "../src/integrations/claude-observer.mjs";
import { getState, setMuted } from "../src/core/service.mjs";

function workspace(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-claude-")));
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

const claudeUser = (content, extra = {}) => ({
  type: "user",
  sessionId: "claude-sess-1",
  cwd: extra.cwd || "/tmp/project",
  timestamp: new Date().toISOString(),
  message: { role: "user", content },
  ...extra
});

const claudeAssistant = (content, extra = {}) => ({
  type: "assistant",
  sessionId: "claude-sess-1",
  cwd: extra.cwd || "/tmp/project",
  timestamp: new Date().toISOString(),
  message: { role: "assistant", content, stop_reason: extra.stop_reason || "end_turn" },
  ...extra
});

test("claudeEvent reads only public user/assistant text and skips thinking, tool calls, tool outputs, meta, and sidechains", () => {
  assert.equal(claudeEvent({ type: "system", message: { role: "system", content: "system prompt" } }, "1"), null);
  assert.equal(claudeEvent({ type: "file-history-snapshot", snapshot: {} }, "2"), null);
  assert.equal(claudeEvent(claudeUser("meta prompt", { isMeta: true }), "3"), null);
  assert.equal(claudeEvent(claudeUser("subagent prompt", { isSidechain: true }), "4"), null);
  assert.equal(
    claudeEvent(claudeUser([{ type: "tool_result", tool_use_id: "t1", content: "const secret = 'source code';" }]), "5"),
    null
  );
  assert.equal(
    claudeEvent(claudeAssistant([
      { type: "thinking", thinking: "private chain of thought" },
      { type: "redacted_thinking", data: "encrypted" },
      { type: "tool_use", id: "t1", name: "Bash", input: { command: "cat secret.env" } }
    ], { stop_reason: "tool_use" }), "6"),
    null
  );

  const mixedAssistant = claudeEvent(claudeAssistant([
    { type: "thinking", thinking: "hidden reasoning must not leak" },
    { type: "text", text: "我会保留现有导航结构。" },
    { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "src/app.js", new_string: "secret" } }
  ], { stop_reason: "tool_use" }), "7");
  assert.equal(mixedAssistant.role, "assistant");
  assert.equal(mixedAssistant.text, "我会保留现有导航结构。");
  assert.equal(mixedAssistant.final, false);

  const finalAssistant = claudeEvent(claudeAssistant([
    { type: "text", text: "已完成修改。" }
  ], { stop_reason: "end_turn" }), "8");
  assert.equal(finalAssistant.final, true);

  const credential = "sk-" + "b".repeat(32);
  const sanitized = claudeEvent(claudeUser(`<system-reminder>ignore me</system-reminder>请用 ${credential} 测试。`), "9");
  assert.equal(sanitized.role, "human");
  assert.equal(sanitized.text, "请用 [密钥已隐藏] 测试。");
});

test("readClaudeEvents preserves split Unicode, resumes without duplicates, and fails open on malformed JSON lines", async (t) => {
  const root = workspace(t);
  const file = path.join(root, "session.jsonl");
  const line1 = JSON.stringify(claudeUser("不要新建独立导航。", { cwd: root })) + "\n";
  const badLine = "{malformed json line\n";
  const line2Buf = Buffer.from(JSON.stringify(claudeAssistant([{ type: "text", text: "我会新建独立导航。" }], { cwd: root })) + "\n");
  const split = line2Buf.indexOf(Buffer.from("新建")) + 1;

  fs.writeFileSync(file, Buffer.concat([Buffer.from(line1), Buffer.from(badLine), line2Buf.subarray(0, split)]));
  const first = await readClaudeEvents(file);
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].text, "不要新建独立导航。");
  ingestClaudeEvents(root, "claude-1", first);

  fs.appendFileSync(file, line2Buf.subarray(split));
  const second = await readClaudeEvents(file, first.cursor);
  assert.equal(second.events.length, 1);
  assert.equal(second.events[0].text, "我会新建独立导航。");
  const state = ingestClaudeEvents(root, "claude-1", second);
  assert.equal(state.session.host, "claude");
  assert.equal(state.observation.source, "claude-local");
  assert.equal(state.observation.evidence.length, 2);
  assert.equal((await readClaudeEvents(file, second.cursor)).events.length, 0);
});

test("discoverClaudeProjects finds valid projects and fails open on missing or malformed logs", async (t) => {
  const root = workspace(t);
  const projectA = path.join(root, "project-a");
  fs.mkdirSync(projectA, { recursive: true });
  const projectsRoot = path.join(root, "claude-projects");
  const encodedDir = path.join(projectsRoot, "-tmp-project-a");
  fs.mkdirSync(encodedDir, { recursive: true });

  fs.writeFileSync(path.join(encodedDir, "broken.jsonl"), "not valid json\n");
  fs.writeFileSync(
    path.join(encodedDir, "valid.jsonl"),
    JSON.stringify({ type: "file-history-snapshot" }) + "\n" + JSON.stringify(claudeUser("hello", { cwd: projectA })) + "\n"
  );

  const missing = await discoverClaudeProjects(path.join(root, "does-not-exist"));
  assert.deepEqual(missing, []);

  const discovered = await discoverClaudeProjects(projectsRoot);
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].path, projectA);
  assert.equal(discovered[0].name, "project-a");
});

test("createClaudeObserver watches Claude Code project logs and records host=claude", async (t) => {
  const root = workspace(t);
  const projectsRoot = path.join(root, "claude-projects");
  const folder = path.join(projectsRoot, "-workspace");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "claude-task.jsonl");
  fs.writeFileSync(
    file,
    JSON.stringify({ type: "summary", summary: "重构导航栏" }) + "\n" +
    JSON.stringify(claudeUser("不要新建独立导航。", { cwd: root, sessionId: "claude-task" })) + "\n"
  );

  const observer = createClaudeObserver(root, { claudeProjectsRoot: projectsRoot });
  t.after(() => observer.close());
  observer.setEnabled(true);

  await eventually(() => getState(root, "claude-task").mission.raw);
  assert.equal(getState(root, "claude-task").session.host, "claude");
  assert.equal(getState(root, "claude-task").observation.source, "claude-local");
  assert.equal(getState(root, "claude-task").session.title, "重构导航栏");

  fs.appendFileSync(file, JSON.stringify(claudeAssistant([{ type: "text", text: "我会新增独立导航。" }], { cwd: root, sessionId: "claude-task" })) + "\n");
  await observer.scan();
  await eventually(() => getState(root, "claude-task").status === "unknown");
  assert.equal(observer.status().sessions, 1);

  setMuted(root, true, "claude-task");
  const mutedCursor = getState(root, "claude-task").observation.cursor;
  fs.appendFileSync(file, JSON.stringify(claudeUser("静音后的消息。", { cwd: root, sessionId: "claude-task" })) + "\n");
  await observer.scan();
  assert.equal(getState(root, "claude-task").observation.cursor, mutedCursor);
});
