import assert from "node:assert/strict";
import test from "node:test";
import { defaultState } from "../src/core/state.mjs";
import { companionStatus, receiptCopy } from "../public/status.js";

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

test("receiptCopy and companionStatus use concise natural copy and preserve observation errors", () => {
  assert.deepEqual(receiptCopy("manual"), {
    ring: "awaiting",
    compact: "纠正内容待粘贴",
    title: "纠正内容已保存",
    detail: "粘贴到原 Codex 任务后才会生效。"
  });
  assert.deepEqual(receiptCopy("pending"), {
    ring: "awaiting",
    compact: "等助手读取",
    title: "已记下，等助手读取",
    detail: "助手下次同步时会拿到这条纠偏。"
  });
  assert.deepEqual(receiptCopy("received"), {
    ring: "resolved",
    compact: "助手已收到",
    title: "助手已收到纠偏",
    detail: "你确认的原话已交给助手，接下来看它的后续回复就行。"
  });
  assert.deepEqual(receiptCopy("not-required"), {
    ring: "dormant",
    compact: "已跳过提醒",
    title: "这条先跳过",
    detail: "继续按当前节奏走，不打断你。"
  });
  assert.deepEqual(receiptCopy("unknown-delivery"), receiptCopy("not-required"));

  const state = defaultState("/tmp/hoop-copy");
  const system = { observer: { enabled: true, error: "" } };
  const config = { mode: "model", hasApiKey: true };
  state.mission.raw = "保持单层导航";
  state.observation.source = "codex-local";

  state.status = "unknown";
  const unknownDefault = companionStatus(state, system, config, true, 1000);
  assert.equal(unknownDefault.compact, "暂时没看清");
  assert.equal(unknownDefault.title, "这次暂时没看清");
  assert.equal(unknownDefault.detail, "信息还不够完整，等下一轮回复再看。");

  state.observation.error = "模型回复太长被截断了，等下再试一次。";
  assert.equal(companionStatus(state, system, config, true, 1000).detail, "模型回复太长被截断了，等下再试一次。");
  state.observation.error = "";

  state.status = "aligned";
  state.alignment.score = 0.92;
  const alignedIndependent = companionStatus(state, system, config, true, 1000);
  assert.equal(alignedIndependent.compact, "方向一致");
  assert.equal(alignedIndependent.title, "方向一致");
  assert.equal(alignedIndependent.detail, "助手当前思路和你的要求对得上。");

  state.observation.source = "mcp";
  assert.equal(companionStatus(state, system, config, true, 1000).detail, "助手提交的方案和你的目标一致。");

  state.observation.sleeping = true;
  const alignedSleeping = companionStatus(state, system, config, true, 1000);
  assert.equal(alignedSleeping.compact, "本轮方向一致");
  assert.equal(alignedSleeping.title, "本轮方向一致");
  assert.equal(alignedSleeping.detail, "这轮走得挺稳，下一轮继续盯着。");
});
