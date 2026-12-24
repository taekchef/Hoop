import assert from "node:assert/strict";
import test from "node:test";
import { defaultState } from "../src/core/state.mjs";
import {
  advanceDemoToFork,
  companionStatus,
  createDemoState,
  DEMO_SAMPLE,
  exitDemoState,
  resolveDemoDecision,
  startDemoState,
  startObserverState
} from "../public/status.js";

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

test("startObserverState computes one consistent disabled state and label", () => {
  const unavailable = startObserverState({ observer: { available: false }, project: { needsSelection: false } }, { mode: "none", hasApiKey: false });
  assert.equal(unavailable.disabled, true);
  assert.equal(unavailable.label, "未找到本机 Codex 任务目录");
  assert.match(unavailable.hint, /体验示例/);

  const needsProject = startObserverState({ observer: { available: true }, project: { needsSelection: true } }, { mode: "none", hasApiKey: false });
  assert.equal(needsProject.disabled, false);
  assert.equal(needsProject.label, "选择工作项目");
  assert.equal(needsProject.hint, "");

  const unmodeled = startObserverState({ observer: { available: true }, project: { needsSelection: false } }, { mode: "none", hasApiKey: false });
  assert.equal(unmodeled.disabled, false);
  assert.equal(unmodeled.label, "连接模型并开始");

  const withInlineKey = startObserverState({ observer: { available: true }, project: { needsSelection: false } }, { mode: "model", hasApiKey: true }, { inlineKey: "sk-test" });
  assert.equal(withInlineKey.disabled, false);
  assert.equal(withInlineKey.label, "连接模型并开始");

  const ready = startObserverState({ observer: { available: true }, project: { needsSelection: false } }, { mode: "model", hasApiKey: true });
  assert.equal(ready.disabled, false);
  assert.equal(ready.label, "开始观察此项目");

  const busy = startObserverState({ observer: { available: true }, project: { needsSelection: false } }, { mode: "none", hasApiKey: false }, { busy: true });
  assert.equal(busy.disabled, true);
  assert.equal(busy.label, "正在验证连接…");
});

test("client-side demo state machine transitions aligned -> fork -> resolved and exits on ignore", () => {
  const initial = createDemoState();
  assert.equal(initial.active, false);
  assert.equal(initial.phase, "idle");

  const aligned = startDemoState("setup");
  assert.equal(aligned.active, true);
  assert.equal(aligned.phase, "aligned");
  assert.equal(aligned.origin, "setup");

  const fork = advanceDemoToFork(aligned);
  assert.equal(fork.active, true);
  assert.equal(fork.phase, "fork");

  const stayed = resolveDemoDecision(fork, "stay", true);
  assert.equal(stayed.active, true);
  assert.equal(stayed.phase, "resolved");
  assert.equal(stayed.receipt.guidance, DEMO_SAMPLE.guidance.stay);
  assert.match(stayed.receipt.title, /已复制/);

  const compared = resolveDemoDecision(fork, "compare", false);
  assert.equal(compared.active, true);
  assert.equal(compared.phase, "resolved");
  assert.equal(compared.receipt.guidance, DEMO_SAMPLE.guidance.compare);
  assert.match(compared.receipt.title, /已就绪/);

  const ignored = resolveDemoDecision(fork, "ignore");
  assert.equal(ignored.active, false);
  assert.equal(ignored.phase, "idle");

  const exited = exitDemoState();
  assert.equal(exited.active, false);
  assert.equal(exited.phase, "idle");
});
