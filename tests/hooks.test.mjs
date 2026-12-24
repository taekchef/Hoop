import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadState } from "../src/core/storage.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repoRoot, "bin", "hoop.mjs");

function runHook(projectDir, payload, host = "codex") {
  return new Promise((resolve, reject) => {
    const nested = path.join(projectDir, "packages", "app");
    fs.mkdirSync(nested, { recursive: true });
    const child = spawn(process.execPath, [cli, "hook", "--host", host, "--project", projectDir], {
      cwd: nested,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) reject(new Error(`Hook exited ${code}: ${stderr}`));
      else resolve({ stdout, stderr });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

test("UserPromptSubmit captures intent at the installed project root and returns compact context", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-hook-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  const result = await runHook(projectDir, {
    hook_event_name: "UserPromptSubmit",
    cwd: path.join(projectDir, "packages", "app"),
    session_id: "session-a",
    prompt: "Keep the Excerpt Notebook peer-level. Do not add separate navigation."
  });

  const output = JSON.parse(result.stdout);
  assert.equal(output.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(output.hookSpecificOutput.additionalContext, /Current human direction:/);
  assert.match(output.hookSpecificOutput.additionalContext, /peer-level/i);
  assert.equal(fs.existsSync(path.join(projectDir, ".hoop", "sessions")), true);
  assert.equal(fs.existsSync(path.join(projectDir, "packages", "app", ".hoop", "sessions")), false);

  await runHook(projectDir, {
    hook_event_name: "UserPromptSubmit",
    cwd: path.join(projectDir, "packages", "app"),
    session_id: "session-a",
    prompt: "Continue with the implementation."
  });
  assert.match(loadState(projectDir, "session-a").mission.summary, /peer-level/i);

  await runHook(projectDir, {
    hook_event_name: "UserPromptSubmit",
    cwd: path.join(projectDir, "packages", "app"),
    session_id: "session-b",
    prompt: "Build a lightweight local companion for another project."
  });
  const nextSession = loadState(projectDir, "session-b");
  assert.equal(nextSession.session.id, "session-b");
  assert.match(nextSession.mission.summary, /lightweight local companion/i);
  assert.match(loadState(projectDir, "session-a").mission.summary, /peer-level/i);
});

test("Stop ends a turn while preserving human direction for the same task", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-task-boundary-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  await runHook(projectDir, {
    hook_event_name: "UserPromptSubmit",
    cwd: projectDir,
    session_id: "session-a",
    prompt: "Keep the Excerpt Notebook peer-level."
  });
  await runHook(projectDir, {
    hook_event_name: "Stop",
    cwd: projectDir,
    session_id: "session-a",
    last_assistant_message: "Implementation and tests are complete."
  });
  assert.equal(loadState(projectDir, "session-a").status, "resolved");

  await runHook(projectDir, {
    hook_event_name: "UserPromptSubmit",
    cwd: projectDir,
    session_id: "session-a",
    prompt: "Build a lightweight local companion for another feature."
  });
  const next = loadState(projectDir, "session-a");
  assert.match(next.mission.raw, /lightweight local companion/i);
  assert.match(next.mission.raw, /Excerpt Notebook/i);
});

test("Stop records a completion glance and fails open with an empty JSON response", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-stop-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  const result = await runHook(projectDir, {
    hook_event_name: "Stop",
    cwd: projectDir,
    last_assistant_message: "Implementation and tests are complete."
  }, "claude");

  assert.deepEqual(JSON.parse(result.stdout), {});
});
