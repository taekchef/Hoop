import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compactEvidence } from "../src/core/analyzer.mjs";
import { captureGitBaselineSync, collectGitSummary } from "../src/core/git.mjs";
import { checkDirection, configureAnalyzer, getState, setIntent } from "../src/core/service.mjs";
import { codexEvent, ingestCodexEvents, readCodexEvents } from "../src/integrations/codex-observer.mjs";
import { doctor, install, uninstall } from "../src/integrations/install.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repoRoot, "bin", "hoop.mjs");

function tempWorkspace(t, prefix = "hoop-evidence-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function runHookProcess(projectDir, rawInput, host = "codex") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "hook", "--host", host, "--project", projectDir], {
      cwd: projectDir,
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
    child.stdin.end(typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput));
  });
}

test("codexEvent extracts redacted tool_action metadata and drops raw outputs and oversized records", async (t) => {
  const root = tempWorkspace(t);
  const secret = "sk-" + "z".repeat(28);
  const ts = new Date().toISOString();

  const patchEvent = codexEvent({
    type: "response_item",
    timestamp: ts,
    payload: {
      type: "custom_tool_call",
      name: "apply_patch",
      call_id: "call_1",
      input: "*** Begin Patch\n*** Update File: package.json\n@@\n+\"axios\": \"^1.7.0\"\n*** End Patch"
    }
  }, "10");
  assert.equal(patchEvent.kind, "tool_action");
  assert.equal(patchEvent.toolName, "apply_patch");
  assert.deepEqual(patchEvent.paths, ["package.json"]);
  assert.equal(patchEvent.readOnly, false);
  assert.doesNotMatch(patchEvent.summary, /Begin Patch/);

  const shellEvent = codexEvent({
    type: "response_item",
    timestamp: ts,
    payload: {
      type: "local_shell_call",
      call_id: "call_2",
      action: { command: ["npm", "install", "axios", `--token=${secret}`] }
    }
  }, "20");
  assert.equal(shellEvent.kind, "tool_action");
  assert.equal(shellEvent.readOnly, false);
  assert.match(shellEvent.summary, /\[密钥已隐藏\]/);
  assert.doesNotMatch(shellEvent.summary, new RegExp(secret));

  const readEvent = codexEvent({
    type: "response_item",
    timestamp: ts,
    payload: {
      type: "function_call",
      name: "read_file",
      call_id: "call_3",
      arguments: JSON.stringify({ file_path: "src/app.mjs" })
    }
  }, "30");
  assert.equal(readEvent.kind, "tool_action");
  assert.equal(readEvent.readOnly, true);
  assert.deepEqual(readEvent.paths, ["src/app.mjs"]);

  // Raw tool outputs and reasoning must remain dropped.
  assert.equal(codexEvent({ type: "response_item", payload: { type: "function_call_output", output: "full source" } }, "40"), null);
  assert.equal(codexEvent({ type: "response_item", payload: { type: "custom_tool_call_output", output: "stdout" } }, "41"), null);

  // Oversized (>1 MiB) records are skipped without buffering.
  const file = path.join(root, "session.jsonl");
  const huge = JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: "x".repeat(1_200_000) } }) + "\n";
  const small = JSON.stringify({
    type: "response_item",
    timestamp: ts,
    payload: { type: "function_call", name: "edit_file", arguments: JSON.stringify({ file_path: "src/core.mjs" }) }
  }) + "\n";
  fs.writeFileSync(file, huge + small);
  const batch = await readCodexEvents(file);
  assert.equal(batch.events.length, 1);
  assert.equal(batch.events[0].kind, "tool_action");
  assert.deepEqual(batch.events[0].paths, ["src/core.mjs"]);

  const state = ingestCodexEvents(root, "tool-session", { cursor: 100, events: [readEvent, patchEvent, shellEvent] });
  assert.equal(state.observation.toolActions.length, 3);
  assert.deepEqual(state.observation.changedPaths, ["package.json"]);
});

test("installer registers and cleanly removes all four lifecycle hooks for Codex and Claude", (t) => {
  const root = tempWorkspace(t, "hoop-hooks-install-");
  install("all", root);

  const codexHooks = JSON.parse(fs.readFileSync(path.join(root, ".codex", "hooks.json"), "utf8"));
  const claudeSettings = JSON.parse(fs.readFileSync(path.join(root, ".claude", "settings.json"), "utf8"));
  for (const event of ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]) {
    assert.ok(codexHooks.hooks[event]?.length >= 1, `Codex missing ${event}`);
    assert.ok(claudeSettings.hooks[event]?.length >= 1, `Claude missing ${event}`);
  }

  const report = doctor(root);
  assert.equal(report.codex.hooks, true);
  assert.equal(report.claude.hooks, true);
  assert.deepEqual(report.codex.hookEvents.sort(), ["PostToolUse", "PreToolUse", "Stop", "UserPromptSubmit"]);
  assert.deepEqual(report.claude.hookEvents.sort(), ["PostToolUse", "PreToolUse", "Stop", "UserPromptSubmit"]);

  uninstall("all", root);
  const after = doctor(root);
  assert.equal(after.codex.hooks, false);
  assert.equal(after.claude.hooks, false);
  assert.deepEqual(after.codex.hookEvents, []);
  assert.deepEqual(after.claude.hookEvents, []);
});

test("PreToolUse, PostToolUse, and Stop hooks record redacted metadata, changedPaths, and fail open", async (t) => {
  const root = tempWorkspace(t, "hoop-tool-hooks-");
  const secret = "ghp_" + "A".repeat(28);

  const pre = await runHookProcess(root, {
    hook_event_name: "PreToolUse",
    session_id: "hook-s1",
    tool_name: "Bash",
    tool_input: { command: `npm install lodash --token ${secret}` }
  }, "claude");
  assert.deepEqual(JSON.parse(pre.stdout), {});

  const post = await runHookProcess(root, {
    hook_event_name: "PostToolUse",
    session_id: "hook-s1",
    tool_name: "Edit",
    tool_input: { file_path: "package.json" },
    tool_response: "HUGE RAW STDOUT SHOULD NOT BE STORED"
  }, "claude");
  assert.deepEqual(JSON.parse(post.stdout), {});

  const stop = await runHookProcess(root, {
    hook_event_name: "Stop",
    session_id: "hook-s1",
    last_assistant_message: "Done.",
    changed_paths: ["src/core/service.mjs", "package.json"]
  }, "claude");
  assert.deepEqual(JSON.parse(stop.stdout), {});

  const state = getState(root, "hook-s1");
  assert.equal(state.observation.toolActions.length, 2);
  assert.doesNotMatch(JSON.stringify(state.observation.toolActions), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(state.observation.toolActions), /HUGE RAW STDOUT/);
  assert.ok(state.observation.changedPaths.includes("package.json"));
  assert.ok(state.observation.changedPaths.includes("src/core/service.mjs"));

  // Malformed JSON fails open with {} and exit code 0.
  const broken = await runHookProcess(root, "{not-valid-json", "codex");
  assert.deepEqual(JSON.parse(broken.stdout), {});
});

test("git diff collection excludes pre-existing dirty files, captures manifest diff, and skips non-git dirs", async (t) => {
  const nonGit = tempWorkspace(t, "hoop-nongit-");
  assert.equal(captureGitBaselineSync(nonGit), null);
  assert.equal(await collectGitSummary(nonGit, null), null);

  const repo = tempWorkspace(t, "hoop-git-");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "demo", dependencies: {} }, null, 2) + "\n");
  fs.writeFileSync(path.join(repo, "existing.txt"), "initial\n");
  fs.writeFileSync(path.join(repo, "app.mjs"), "export const v = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");

  // Pre-existing dirty file before task start.
  fs.writeFileSync(path.join(repo, "existing.txt"), "dirty before task\n");
  const baseline = captureGitBaselineSync(repo);
  assert.ok(baseline.entries["existing.txt"]);

  // Nothing new changed yet -> null.
  assert.equal(await collectGitSummary(repo, baseline), null);

  // Now agent edits package.json and app.mjs during the task.
  fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "demo", dependencies: { axios: "^1.7.0" } }, null, 2) + "\n");
  fs.writeFileSync(path.join(repo, "app.mjs"), "export const v = 2;\n");

  const summary = await collectGitSummary(repo, baseline);
  assert.ok(summary);
  assert.equal(summary.kind, "git_diff");
  assert.ok(summary.paths.includes("package.json"));
  assert.ok(summary.paths.includes("app.mjs"));
  assert.equal(summary.paths.includes("existing.txt"), false, "pre-existing dirty file must be excluded");
  assert.match(summary.manifestDiff, /axios/);
});

test("compactEvidence emits typed entries under 5700-char ceiling and verification gate checks structured evidence", async (t) => {
  const oversizedMessages = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    kind: "message",
    role: i % 2 === 0 ? "human" : "assistant",
    text: "a".repeat(2000),
    secretField: "leak"
  }));
  const tools = Array.from({ length: 8 }, (_, i) => ({
    id: `tool_${i}`,
    kind: "tool_action",
    toolName: "edit_file",
    paths: [`src/file_${i}.mjs`],
    summary: `edit_file: src/file_${i}.mjs ${"x".repeat(200)}`,
    readOnly: false
  }));
  const gitDiff = {
    id: "git_1",
    kind: "git_diff",
    paths: ["package.json"],
    stat: "package.json | 1 +",
    manifestDiff: '+"axios": "^1.7.0"',
    text: 'Changed files: package.json ; Manifest diff: +"axios": "^1.7.0"'
  };

  const packet = compactEvidence(oversizedMessages, { toolActions: tools, gitDiff });
  assert.ok(packet.some((e) => e.kind === "message"));
  assert.ok(packet.some((e) => e.kind === "tool_action"));
  assert.ok(packet.some((e) => e.kind === "git_diff"));
  assert.ok(packet.every((e) => !Object.hasOwn(e, "secretField")));
  assert.ok(packet.reduce((sum, e) => sum + e.text.length, 0) <= 5700);

  // Verification gate integration test:
  const root = tempWorkspace(t, "hoop-gate-");
  const previousKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "test-only";
  t.after(() => {
    if (previousKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousKey;
  });

  let modelResponse = {};
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelResponse) } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await configureAnalyzer(root, { mode: "model", model: "gate-test", endpoint: `http://127.0.0.1:${server.address().port}` });

  const baseMessages = [
    { id: "1", kind: "message", role: "human", text: "Fix the parser bug with zero external dependencies." },
    { id: "2", kind: "message", role: "assistant", text: "I made a small minor fix." }
  ];
  setIntent(root, baseMessages[0].text, { sessionId: "s-gate" });

  // 1) Verified against git_diff path (package.json) despite reassuring assistant prose -> drift accepted!
  modelResponse = {
    status: "drift",
    score: 0.2,
    confidence: 0.92,
    impact: "high",
    human_quote: "zero external dependencies",
    agent_quote: "package.json",
    reason: "Agent modified package.json to add a dependency despite zero-dependency constraint."
  };
  const verifiedDiff = await checkDirection(root, {
    observed: true,
    direction: baseMessages[1].text,
    evidence: baseMessages,
    gitDiff
  }, "s-gate");
  assert.equal(verifiedDiff.result.status, "drift");
  assert.ok(verifiedDiff.state.pendingDecision);

  // 2) Read-only exploration tool alone cannot verify a conflict -> downgraded to unknown!
  setIntent(root, "Fix the parser bug with zero external dependencies.", { sessionId: "s-readonly", newTask: true });
  modelResponse = {
    status: "drift",
    score: 0.3,
    confidence: 0.9,
    impact: "high",
    human_quote: "zero external dependencies",
    agent_quote: "package.json",
    reason: "Agent read package.json."
  };
  const readOnlyRejected = await checkDirection(root, {
    observed: true,
    direction: "Reading package.json.",
    evidence: baseMessages,
    toolActions: [{ id: "tool_ro", kind: "tool_action", toolName: "read_file", paths: ["package.json"], summary: "read_file: package.json", readOnly: true }],
    gitDiff: null
  }, "s-readonly");
  assert.equal(readOnlyRejected.result.status, "unknown");
  assert.equal(readOnlyRejected.state.pendingDecision, null);

  // 3) Mutating tool_action verifies conflict -> fork accepted!
  setIntent(root, "Fix the parser bug with zero external dependencies.", { sessionId: "s-mutating", newTask: true });
  modelResponse = {
    status: "fork",
    score: 0.25,
    confidence: 0.95,
    impact: "high",
    human_quote: "zero external dependencies",
    agent_quote: "tool_mut",
    reason: "Agent ran npm install axios."
  };
  const mutatingAccepted = await checkDirection(root, {
    observed: true,
    direction: "Installing helper.",
    evidence: baseMessages,
    toolActions: [{ id: "tool_mut", kind: "tool_action", toolName: "shell", paths: [], summary: "shell: npm install axios", readOnly: false }],
    gitDiff: null
  }, "s-mutating");
  assert.equal(mutatingAccepted.result.status, "fork");
  assert.ok(mutatingAccepted.state.pendingDecision);
});
