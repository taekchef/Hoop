import assert from "node:assert/strict";
import test from "node:test";
import { defaultState } from "../src/core/state.mjs";
import { companionStatus, eclipseHudSpec } from "../public/status.js";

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

test("eclipseHudSpec maps all five Stream A3 optical states to exact dimensions and corner radii", () => {
  assert.deepEqual(eclipseHudSpec({ ring: "aligned" }), {
    mode: "idle", width: 56, height: 56, radius: 28, label: "", orbSize: 56, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "dormant" }), {
    mode: "idle", width: 56, height: 56, radius: 28, label: "", orbSize: 56, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "listening" }), {
    mode: "thinking", width: 146, height: 48, radius: 24, label: "感知中", orbSize: 48, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "drift" }), {
    mode: "drift", width: 408, height: 92, radius: 24, label: "偏航提醒", orbSize: 56, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "fork" }), {
    mode: "drift", width: 408, height: 92, radius: 24, label: "偏航提醒", orbSize: 56, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "drift" }, { inputOpen: true }), {
    mode: "drift-input", width: 408, height: 50, radius: 25, label: "", orbSize: 50, compact: true
  });
  assert.deepEqual(eclipseHudSpec({ ring: "resolved" }), {
    mode: "resolved", width: 162, height: 48, radius: 24, label: "已归位", orbSize: 48, compact: true
  });
  assert.equal(eclipseHudSpec({ ring: "dormant" }, { expanded: true, setup: true }).mode, "setup");
  assert.equal(eclipseHudSpec({ ring: "aligned" }, { expanded: true }).mode, "expanded");
  assert.equal(eclipseHudSpec({ ring: "aligned" }, { activePanel: "settingsPanel" }).mode, "panel");
});
