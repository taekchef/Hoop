import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkDirection, decide, getState, setIntent } from "../src/core/service.mjs";
import { stateForDecision } from "../src/core/storage.mjs";

test("two agent threads in one project keep decisions isolated", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-sessions-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  setIntent(projectDir, "Keep notes in one hierarchy.", { newTask: true, sessionId: "thread-a", host: "codex" });
  setIntent(projectDir, "Keep the settings panel compact.", { newTask: true, sessionId: "thread-b", host: "claude" });
  const a = await checkDirection(projectDir, { direction: "Create separate navigation.", impact: "high", reversibility: "hard" }, "thread-a");
  const b = await checkDirection(projectDir, { direction: "Open a large dashboard.", impact: "high", reversibility: "hard" }, "thread-b");

  assert.equal(stateForDecision(projectDir, a.state.pendingDecision.id).session.id, "thread-a");
  decide(projectDir, "stay", "", "thread-a");
  assert.equal(getState(projectDir, "thread-a").pendingDecision, null);
  assert.equal(getState(projectDir, "thread-b").pendingDecision.id, b.state.pendingDecision.id);
});
