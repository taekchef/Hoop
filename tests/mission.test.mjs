import assert from "node:assert/strict";
import test from "node:test";
import { captureIntent, extractConstraints, summarizeIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

test("extracts explicit product constraints from a task", () => {
  const prompt = "Add an Excerpt Notebook. It should sit at the same level as other notes. Do not create separate navigation or ordering.";
  const constraints = extractConstraints(prompt);
  assert.ok(constraints.some((item) => item.includes("same level")));
  assert.ok(constraints.some((item) => item.toLowerCase().includes("do not create separate navigation")));
  assert.match(summarizeIntent(prompt), /same level/i);
});

test("a correction refines rather than replacing the whole mission", () => {
  const state = defaultState("/tmp/hoop-test");
  captureIntent(state, "Add an Excerpt Notebook.", "test", { newTask: true });
  captureIntent(state, "No, keep it peer-level with existing notes.", "test", { newTask: false });
  assert.match(state.mission.summary, /peer-level/i);
  assert.ok(state.timeline.some((item) => item.type === "correction"));
});
