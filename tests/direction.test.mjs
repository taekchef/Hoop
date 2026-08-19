import assert from "node:assert/strict";
import test from "node:test";
import { assessDirection, finishTask, recordDecision } from "../src/core/direction.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

function excerptState() {
  const state = defaultState("/tmp/weibei");
  captureIntent(
    state,
    "Add an Excerpt Notebook. It should sit at the same level as other notes. Do not create separate navigation or ordering.",
    "test",
    { newTask: true }
  );
  return state;
}

test("detects the known Excerpt Notebook structural fork", () => {
  const { state, result } = assessDirection(excerptState(), {
    direction: "Create a specialized excerpt subsystem with its own navigation and ordering controls.",
    impact: "high",
    reversibility: "hard"
  });
  assert.equal(result.status, "fork");
  assert.ok(result.reasons.length >= 1);
  assert.equal(state.pendingDecision.agentDirection.includes("specialized"), true);
});

test("stays silent for a direction that preserves the intent", () => {
  const { state, result } = assessDirection(excerptState(), {
    direction: "Reuse the existing Note entity and expose excerpts as a peer notebook.",
    impact: "medium",
    reversibility: "easy"
  });
  assert.equal(result.status, "aligned");
  assert.equal(state.pendingDecision, null);
});

test("stay records a reusable project rule", () => {
  const assessed = assessDirection(excerptState(), {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  });
  const decided = recordDecision(assessed.state, "stay");
  assert.equal(decided.result.ok, true);
  assert.equal(decided.state.status, "resolved");
  assert.ok(decided.state.memory.rules.length === 1);
});

test("ignore suppresses the same concern without saving memory", () => {
  const assessed = assessDirection(excerptState(), {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  });
  const decided = recordDecision(assessed.state, "ignore");
  assert.equal(decided.state.memory.rules.length, 0);
  const repeated = assessDirection(decided.state, {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  });
  assert.equal(repeated.result.status, "aligned");
});

test("quiet mode suppresses new direction cards and completion warnings", () => {
  const state = excerptState();
  state.muted = true;
  const assessed = assessDirection(state, {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  });
  assert.equal(assessed.result.detectedStatus, "fork");
  assert.equal(assessed.result.status, "aligned");
  assert.equal(assessed.state.pendingDecision, null);
  const finished = finishTask(assessed.state, "Implemented the feature.");
  assert.equal(finished.result.aligned, true);
  assert.equal(finished.result.muted, undefined);
});

test("stance changes how readily Hoop questions a high-impact alternative", () => {
  const proposal = {
    direction: "Introduce a compact event journal and a new visual comparison view.",
    impact: "high",
    reversibility: "moderate",
    alternatives: ["Keep the existing flow", "Add the comparison view"]
  };
  const following = excerptState();
  following.stance = "follow";
  assert.equal(assessDirection(following, proposal).result.status, "aligned");

  const questioning = excerptState();
  questioning.stance = "question";
  assert.equal(assessDirection(questioning, proposal).result.status, "fork");
});
