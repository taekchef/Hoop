import { EventEmitter } from "node:events";
import { captureIntent } from "./mission.mjs";
import { assessDirection, finishTask, recordDecision } from "./direction.mjs";
import { addTimeline } from "./state.mjs";
import { loadState, resetState, resolveProjectDir, updateState } from "./storage.mjs";

export const events = new EventEmitter();
events.setMaxListeners(100);

function publish(state) {
  events.emit("state", state);
  return state;
}

export function getState(projectDir) {
  return loadState(resolveProjectDir(projectDir));
}

export function setIntent(projectDir, prompt, options = {}) {
  const root = resolveProjectDir(projectDir);
  const state = updateState(root, (current) => captureIntent(current, prompt, options.source || "user", options));
  return publish(state);
}

export function checkDirection(projectDir, proposal) {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = updateState(root, (current) => {
    const assessed = assessDirection(current, proposal);
    result = assessed.result;
    return assessed.state;
  });
  publish(state);
  return { state, result };
}

export function decide(projectDir, action, note = "") {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = updateState(root, (current) => {
    const decided = recordDecision(current, action, note);
    result = decided.result;
    return decided.state;
  });
  publish(state);
  return { state, result };
}

export function finish(projectDir, summary = "") {
  const root = resolveProjectDir(projectDir);
  let result;
  const state = updateState(root, (current) => {
    const finished = finishTask(current, summary);
    result = finished.result;
    return finished.state;
  });
  publish(state);
  return { state, result };
}

export function setStance(projectDir, stance) {
  const root = resolveProjectDir(projectDir);
  const allowed = ["follow", "balance", "question"];
  if (!allowed.includes(stance)) throw new Error(`Unknown stance: ${stance}`);
  const state = updateState(root, (current) => {
    current.stance = stance;
    addTimeline(current, "setting", "Stance changed", stance);
    return current;
  });
  return publish(state);
}

export function setMuted(projectDir, muted) {
  const root = resolveProjectDir(projectDir);
  const state = updateState(root, (current) => {
    current.muted = Boolean(muted);
    if (current.muted && ["fork", "drift"].includes(current.status)) current.status = "aligned";
    if (!current.muted && current.pendingDecision) current.status = current.pendingDecision.kind;
    addTimeline(current, "setting", current.muted ? "Hoop muted" : "Hoop unmuted", "Current task");
    return current;
  });
  return publish(state);
}

export function reset(projectDir) {
  const state = resetState(resolveProjectDir(projectDir));
  return publish(state);
}
