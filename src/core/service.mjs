import { EventEmitter } from "node:events";
import { analyzeDirection, getAnalyzerConfig, loadAnalyzerSettings, saveAnalyzerConfig, testAnalyzer } from "./analyzer.mjs";
import { captureGitBaselineSync, collectGitSummary } from "./git.mjs";
import { captureIntent } from "./mission.mjs";
import { assessDirection, finishTask, recordDecision } from "./direction.mjs";
import { addProjectRule, addProjectRuleAsync, loadProjectRules, removeProjectRule, removeProjectRuleAsync } from "./rules.mjs";
import { addChangedPaths, addTimeline, addToolAction } from "./state.mjs";
import { makeId, nowIso } from "./utils.mjs";
import { loadState, resetState, resolveProjectDir, updateState } from "./storage.mjs";

export const events = new EventEmitter();
events.setMaxListeners(100);

function withProjectRules(root, state) {
  state.memory = { ...(state.memory || {}), rules: loadProjectRules(root) };
  return state;
}

function publish(state) {
  events.emit("state", state);
  return state;
}

export function getState(projectDir, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  return withProjectRules(root, loadState(root, sessionId));
}

export function setIntent(projectDir, prompt, options = {}) {
  const root = resolveProjectDir(projectDir);
  const sessionId = options.sessionId || "local";
  const state = updateState(root, (current) => {
    const isNew = options.newTask === true || !current.mission.raw;
    captureIntent(current, prompt, options.source || "user", options);
    if (isNew) {
      current.observation.gitBaseline = captureGitBaselineSync(root);
    }
    return current;
  }, sessionId);
  return publish(withProjectRules(root, state));
}

export function recordToolAction(projectDir, action, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  const state = updateState(root, (current) => {
    addToolAction(current, action);
    if (action && !action.readOnly && Array.isArray(action.paths) && action.paths.length) {
      addChangedPaths(current, action.paths);
    }
    current.observation.lastEventAt = action?.at || nowIso();
    current.observation.activity = "running";
    current.observation.sleeping = false;
    return current;
  }, sessionId);
  return publish(withProjectRules(root, state));
}

export async function checkDirection(projectDir, proposal, sessionId = "local") {
  const root = resolveProjectDir(projectDir);
  if (proposal.signal?.aborted) return { state: getState(root, sessionId), result: { status: "unknown", error: "检查已取消。" } };
  const snapshot = publish(withProjectRules(root, updateState(root, (state) => {
    state.observation.requestId = makeId("check");
    state.observation.checkingUntil = Date.now() + loadAnalyzerSettings(root).timeoutMs;
    if (!state.pendingDecision) state.status = "listening";
    return state;
  }, sessionId)));
  const gitDiff = proposal.gitDiff !== undefined
    ? proposal.gitDiff
    : await collectGitSummary(root, snapshot.observation.gitBaseline);
  const enrichedProposal = {
    ...proposal,
    toolActions: proposal.toolActions !== undefined ? proposal.toolActions : snapshot.observation.toolActions,
    changedPaths: proposal.changedPaths !== undefined ? proposal.changedPaths : snapshot.observation.changedPaths,
    ...(gitDiff ? { gitDiff } : {})
  };
  let analysis;
  try {
    analysis = await analyzeDirection(root, snapshot, enrichedProposal);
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
  const state = withProjectRules(root, updateState(root, (current) => {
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
  }, sessionId));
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
  let retainedText = "";
  const state = updateState(root, (current) => {
    const pendingHumanDirection = current.pendingDecision?.humanDirection || "";
    const decided = recordDecision(current, action, note, options);
    result = decided.result;
    if (result.ok && String(action || "").toLowerCase() === "stay" && options.retainRule === true) {
      retainedText = note || pendingHumanDirection;
    }
    return decided.state;
  }, sessionId);
  if (retainedText) {
    addProjectRule(root, retainedText, "human-decision");
  }
  const hydrated = withProjectRules(root, state);
  publish(hydrated);
  return { state: hydrated, result };
}

export function listRules(projectDir) {
  return loadProjectRules(resolveProjectDir(projectDir));
}

export function addRuleForProject(projectDir, text, source = "human") {
  return addProjectRule(resolveProjectDir(projectDir), text, source);
}

export function addRuleForProjectAsync(projectDir, text, source = "human") {
  return addProjectRuleAsync(resolveProjectDir(projectDir), text, source);
}

export function removeRuleForProject(projectDir, id) {
  return removeProjectRule(resolveProjectDir(projectDir), id);
}

export function removeRuleForProjectAsync(projectDir, id) {
  return removeProjectRuleAsync(resolveProjectDir(projectDir), id);
}

export function markDelivered(projectDir, sessionId, responseId) {
  const root = resolveProjectDir(projectDir);
  return publish(withProjectRules(root, updateState(root, (state) => {
    if (state.lastDecision?.id === responseId) state.lastDecision.delivery = "received";
    return state;
  }, sessionId)));
}

export function finish(projectDir, summary = "", sessionId = "local", options = {}) {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = withProjectRules(root, updateState(root, (current) => {
    if (Array.isArray(options.changedPaths) && options.changedPaths.length) {
      addChangedPaths(current, options.changedPaths);
    }
    const finished = finishTask(current, summary);
    result = finished.result;
    return finished.state;
  }, sessionId));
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

export function reset(projectDir, sessionId = "local") {
  const state = resetState(resolveProjectDir(projectDir), sessionId);
  return publish(state);
}
