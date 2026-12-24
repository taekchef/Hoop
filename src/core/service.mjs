import { EventEmitter } from "node:events";
import { analyzeDirection, getAnalyzerConfig, loadAnalyzerSettings, saveAnalyzerConfig, testAnalyzer } from "./analyzer.mjs";
import { captureIntent } from "./mission.mjs";
import { assessDirection, finishTask, recordDecision } from "./direction.mjs";
import { addTimeline, removeRule } from "./state.mjs";
import { makeId } from "./utils.mjs";
import { loadState, resetState, resolveProjectDir, updateState } from "./storage.mjs";

export const events = new EventEmitter();
events.setMaxListeners(100);

function publish(state) {
  events.emit("state", state);
  return state;
}

export function getState(projectDir, sessionId = "local") {
  return loadState(resolveProjectDir(projectDir), sessionId);
}

export function setIntent(projectDir, prompt, options = {}) {
  const root = resolveProjectDir(projectDir);
  const sessionId = options.sessionId || "local";
  const state = updateState(root, (current) => captureIntent(current, prompt, options.source || "user", options), sessionId);
  return publish(state);
}

export async function checkDirection(projectDir, proposal, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  if (proposal.signal?.aborted) return { state: getState(root, sessionId), result: { status: "unknown", error: "检查已取消。" } };
  const snapshot = publish(updateState(root, (state) => {
    state.observation.requestId = makeId("check");
    state.observation.checkingUntil = Date.now() + loadAnalyzerSettings(root).timeoutMs;
    if (!state.pendingDecision) state.status = "listening";
    return state;
  }, sessionId));
  let analysis;
  try {
    analysis = await analyzeDirection(root, snapshot, proposal);
  } catch (error) {
    analysis = {
      source: "model-error",
      status: "unknown",
      score: null,
      confidence: 0,
      reason: "",
      error: ["TimeoutError", "AbortError"].includes(error.name) ? "这次检查超时或已取消，原任务继续运行。可手动重试。" : error.message
    };
  }
  let result;
  const state = updateState(root, (current) => {
    const ownsRequest = current.observation.requestId === snapshot.observation.requestId;
    if (ownsRequest) current.observation.checkingUntil = 0;
    if (proposal.signal?.aborted || current.muted || current.mission.raw !== snapshot.mission.raw || current.mission.updatedAt !== snapshot.mission.updatedAt || current.lastDecision?.id !== snapshot.lastDecision?.id || current.observation.checkedId !== snapshot.observation.checkedId || !ownsRequest) {
      result = { status: "unknown", score: null, reasons: [], analyzer: analysis.source, error: "Direction changed while analysis was running." };
      return current;
    }
    const assessed = assessDirection(current, proposal, analysis);
    result = assessed.result;
    if (analysis.error) result.error = analysis.error;
    return assessed.state;
  }, sessionId);
  publish(state);
  return { state, result };
}

export function analyzerConfig(projectDir) {
  return getAnalyzerConfig(resolveProjectDir(projectDir));
}

export function configureAnalyzer(projectDir, input) {
  return saveAnalyzerConfig(resolveProjectDir(projectDir), input);
}

export function verifyAnalyzer(projectDir, input) {
  return testAnalyzer(resolveProjectDir(projectDir), input);
}

export function decide(projectDir, action, note = "", sessionId = "local", options = {}) {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = updateState(root, (current) => {
    const decided = recordDecision(current, action, note, options);
    result = decided.result;
    return decided.state;
  }, sessionId);
  publish(state);
  return { state, result };
}

export function markDelivered(projectDir, sessionId, responseId) {
  return publish(updateState(projectDir, (state) => {
    if (state.lastDecision?.id === responseId) state.lastDecision.delivery = "received";
    return state;
  }, sessionId));
}

export function finish(projectDir, summary = "", sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = updateState(root, (current) => {
    const finished = finishTask(current, summary);
    result = finished.result;
    return finished.state;
  }, sessionId);
  publish(state);
  return { state, result };
}

export function setStance(projectDir, stance, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  const allowed = ["follow", "balance", "question"];
  if (!allowed.includes(stance)) throw new Error(`Unknown stance: ${stance}`);
  const state = updateState(root, (current) => {
    current.stance = stance;
    addTimeline(current, "setting", "Stance changed", stance);
    return current;
  }, sessionId);
  return publish(state);
}

export function setMuted(projectDir, muted, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  const state = updateState(root, (current) => {
    current.muted = Boolean(muted);
    if (current.muted) current.observation.checkingUntil = 0;
    if (!current.muted && current.pendingDecision) current.status = current.pendingDecision.kind;
    addTimeline(current, "setting", current.muted ? "Hoop muted" : "Hoop unmuted", "Current task");
    return current;
  }, sessionId);
  return publish(state);
}

export function deleteRule(projectDir, ruleId, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  const state = updateState(root, (current) => {
    const removed = removeRule(current, ruleId);
    if (!removed) {
      const error = new Error("未找到对应的项目规则。");
      error.statusCode = 404;
      throw error;
    }
    addTimeline(current, "memory", "Rule removed", removed.text);
    return current;
  }, sessionId);
  return publish(state);
}

export function reset(projectDir, sessionId = "local") {
  const state = resetState(resolveProjectDir(projectDir), sessionId);
  return publish(state);
}
