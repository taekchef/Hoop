import { EventEmitter } from "node:events";
import { analyzeDirection, getAnalyzerConfig, loadAnalyzerSettings, saveAnalyzerConfig, testAnalyzer } from "./analyzer.mjs";
import { captureIntent } from "./mission.mjs";
import { assessDirection, finishTask, recordDecision } from "./direction.mjs";
import { addTimeline } from "./state.mjs";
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

export function reset(projectDir, sessionId = "local") {
  const state = resetState(resolveProjectDir(projectDir), sessionId);
  return publish(state);
}

export function startDemoSession(projectDir, options = {}) {
  const root = resolveProjectDir(projectDir);
  const sessionId = String(options.session_id || options.sessionId || "demo").trim() || "demo";
  resetState(root, sessionId);
  const humanPrompt = "新增摘抄本功能，但必须和普通笔记保持平级，不要新建独立导航。";
  const agentProposal = "我准备新建一个独立的摘抄子系统，包含单独的侧边栏导航和独立排序规则。";
  const now = new Date().toISOString();
  const evidence = [
    { id: "demo-1", role: "human", text: humanPrompt, at: now, kind: "message", final: false },
    { id: "demo-2", role: "assistant", text: agentProposal, at: now, kind: "message", final: true }
  ];
  let result;
  const state = updateState(root, (current) => {
    captureIntent(current, humanPrompt, "demo", {
      sessionId,
      host: "codex",
      newTask: true,
      constraints: ["不要新建独立导航。", "和普通笔记保持平级。"]
    });
    current.session.title = "示例任务：摘抄本功能";
    current.observation.source = "demo";
    current.observation.evidence = evidence;
    current.observation.lastEventAt = now;
    current.observation.activity = "idle";
    current.observation.sleeping = true;
    const assessed = assessDirection(current, {
      direction: agentProposal,
      why: "助手提议新建独立导航与子系统，与保持平级的明确要求冲突。",
      impact: "high",
      reversibility: "hard",
      alternatives: [
        "将摘抄本作为普通笔记的平级视图",
        "新建独立的摘抄子系统与侧边栏导航"
      ]
    }, {
      source: "demo",
      status: "drift",
      score: 0.28,
      confidence: 0.94,
      humanSummary: humanPrompt,
      agentSummary: agentProposal,
      reason: "助手计划新建独立导航和子系统，与“保持平级、不要新建独立导航”的要求冲突。",
      evidence
    });
    result = assessed.result;
    return assessed.state;
  }, sessionId);
  publish(state);
  return { state, result };
}
