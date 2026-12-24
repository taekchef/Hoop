import assert from "node:assert/strict";
import test from "node:test";
import { defaultState } from "../src/core/state.mjs";
import { companionStatus } from "../public/status.js";

test("the ring distinguishes evidence, in-flight checks, undelivered choices and stale receipts", () => {
  const state = defaultState("/tmp/hoop-ring");
  const system = { observer: { enabled: true, error: "" } };
  const config = { mode: "model", hasApiKey: true };
  const view = (connected = true) => companionStatus(state, system, config, connected, 1000);
  assert.equal(view().ring, "dormant");
  state.mission.raw = "保留现有导航";
  state.observation.source = "codex-local";
  state.status = "listening";
  assert.equal(view().ring, "dormant", "a new prompt is not an active model request");
  state.observation.checkingUntil = 2000;
  assert.equal(view().ring, "listening");
  state.observation.checkingUntil = 500;
  assert.equal(view().ring, "unknown", "a dead request cannot animate forever");
  state.observation.checkingUntil = 0;
  state.status = "aligned";
  assert.equal(view().ring, "dormant", "no result cannot imply alignment");
  state.alignment.score = .9;
  assert.equal(view().ring, "aligned");
  config.hasApiKey = false;
  assert.equal(view().ring, "unknown");
  config.hasApiKey = true;
  for (const kind of ["fork", "drift"]) {
    state.pendingDecision = { kind };
    assert.equal(view().ring, kind);
  }
  assert.equal(view(false).ring, "unknown", "disconnection overrides stale attention");
  system.observer.error = "读取失败";
  assert.equal(view().ring, "unknown");
  system.observer.error = "";
  state.muted = true;
  assert.equal(view().ring, "paused");
  state.muted = false;
  system.observer.enabled = false;
  assert.equal(view().ring, "paused");
  system.observer.enabled = true;
  state.pendingDecision = null;
  state.status = "resolved";
  state.trajectory.updatedAt = "2026-09-06T00:00:00Z";
  state.lastDecision = { id: "one", at: "2026-09-06T00:00:01Z", delivery: "manual" };
  assert.equal(view().ring, "awaiting");
  state.lastDecision.delivery = "pending";
  assert.equal(view().ring, "awaiting");
  state.lastDecision.delivery = "received";
  assert.equal(view().ring, "resolved");
  assert.equal(view(false).receipt, null, "an old delivery receipt must not hide a disconnection");
  system.observer.error = "读取失败";
  assert.equal(view().receipt, null, "an old receipt must not hide an observer error");
  system.observer.error = "";
  state.lastDecision.delivery = "not-required";
  assert.equal(view().ring, "dormant", "ignore is not alignment or delivery");
  state.lastDecision.delivery = "received";
  state.trajectory.updatedAt = "2026-09-06T00:00:02Z";
  assert.equal(view().receipt, null, "a previous receipt must not hide a newer result");
  state.status = "unknown";
  assert.equal(view().ring, "unknown");
});

test("companionStatus reflects stance in quiet/aligned states without overriding high-priority states", () => {
  const system = { observer: { enabled: true, error: "" } };
  const config = { mode: "model", hasApiKey: true };
  const makeState = (stance) => {
    const state = defaultState("/tmp/hoop-stance-status");
    state.stance = stance;
    state.mission.raw = "复用现有组件";
    state.observation.source = "codex-local";
    state.status = "aligned";
    state.alignment.score = 0.92;
    return state;
  };

  const followView = companionStatus(makeState("follow"), system, config, true, 1000);
  const balanceView = companionStatus(makeState("balance"), system, config, true, 1000);
  const questionView = companionStatus(makeState("question"), system, config, true, 1000);
  const unknownStanceView = companionStatus(makeState("invalid-stance"), system, config, true, 1000);

  assert.equal(followView.ring, "aligned");
  assert.equal(balanceView.ring, "aligned");
  assert.equal(questionView.ring, "aligned");
  assert.match(followView.detail, /静默跟随/);
  assert.match(balanceView.detail, /平衡提醒/);
  assert.match(questionView.detail, /主动发问/);
  assert.equal(unknownStanceView.detail, balanceView.detail);

  // High-priority states must still take precedence regardless of stance.
  const paused = makeState("question");
  paused.muted = true;
  assert.equal(companionStatus(paused, system, config, true, 1000).ring, "paused");

  const disconnected = makeState("follow");
  assert.equal(companionStatus(disconnected, system, config, false, 1000).ring, "unknown");

  const manualReceipt = makeState("question");
  manualReceipt.status = "resolved";
  manualReceipt.trajectory.updatedAt = "2026-09-06T00:00:00Z";
  manualReceipt.lastDecision = { id: "r1", at: "2026-09-06T00:00:01Z", delivery: "manual" };
  assert.equal(companionStatus(manualReceipt, system, config, true, 1000).ring, "awaiting");
});
