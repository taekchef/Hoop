import assert from "node:assert/strict";
import test from "node:test";
import { defaultState } from "../src/core/state.mjs";
import { companionStatus, HUD_SPECS, resolveHudMode } from "../public/status.js";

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

test("Stream A2 HUD resolves 5 core optical states and exact window dimensions/radii", () => {
  assert.deepEqual(HUD_SPECS.idle, { width: 68, height: 38, radius: 19 });
  assert.deepEqual(HUD_SPECS.thinking, { width: 148, height: 42, radius: 21 });
  assert.deepEqual(HUD_SPECS.drift, { width: 404, height: 92, radius: 22 });
  assert.deepEqual(HUD_SPECS["drift-input"], { width: 404, height: 48, radius: 24 });
  assert.deepEqual(HUD_SPECS.resolved, { width: 164, height: 42, radius: 21 });

  assert.deepEqual(resolveHudMode({ ring: "aligned" }), { mode: "idle", spec: HUD_SPECS.idle });
  assert.deepEqual(resolveHudMode({ ring: "dormant" }), { mode: "idle", spec: HUD_SPECS.idle });
  assert.deepEqual(resolveHudMode({ ring: "listening" }), { mode: "thinking", spec: HUD_SPECS.thinking });
  assert.deepEqual(resolveHudMode({ ring: "drift" }), { mode: "drift", spec: HUD_SPECS.drift });
  assert.deepEqual(resolveHudMode({ ring: "fork" }), { mode: "drift", spec: HUD_SPECS.drift });
  assert.deepEqual(resolveHudMode({ ring: "drift" }, { inputMode: true }), { mode: "drift-input", spec: HUD_SPECS["drift-input"] });
  assert.deepEqual(resolveHudMode({ ring: "drift" }, { compareMode: true }), { mode: "compare", spec: HUD_SPECS.compare });
  assert.deepEqual(resolveHudMode({ ring: "resolved" }), { mode: "resolved", spec: HUD_SPECS.resolved });
  assert.deepEqual(resolveHudMode({ ring: "awaiting" }, { resolvedFlash: true }), { mode: "resolved", spec: HUD_SPECS.resolved });
  assert.deepEqual(resolveHudMode({ ring: "dormant" }, { setupVisible: true, expanded: true }), { mode: "setup", spec: HUD_SPECS.setup });
  assert.deepEqual(resolveHudMode({ ring: "drift" }, { activePanel: "settingsPanel" }), { mode: "panel", spec: HUD_SPECS.panel });
});

