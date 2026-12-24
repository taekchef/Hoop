import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defaultState, sanitizeState } from "./state.mjs";

export function resolveProjectDir(candidate = process.env.HOOP_PROJECT_DIR || process.cwd()) {
  return path.resolve(candidate);
}

function normalizedSessionId(sessionId) {
  return String(sessionId || "local").trim().slice(0, 180) || "local";
}

export function sessionsDir(projectDir = resolveProjectDir()) {
  return path.join(projectDir, ".hoop", "sessions");
}

export function statePath(projectDir = resolveProjectDir(), sessionId = "local") {
  const id = normalizedSessionId(sessionId);
  const key = crypto.createHash("sha256").update(id).digest("hex").slice(0, 24);
  return path.join(sessionsDir(projectDir), `${key}.json`);
}

export function loadState(projectDir = resolveProjectDir(), sessionId = "local") {
  const id = normalizedSessionId(sessionId);
  const file = statePath(projectDir, id);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return sanitizeState(parsed, projectDir);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      console.error(`[hoop] Could not read ${file}: ${error.message}`);
    }
    const state = defaultState(projectDir);
    state.session.id = id;
    return state;
  }
}

export async function readStateFile(file, projectDir = resolveProjectDir()) {
  const parsed = JSON.parse(await fs.promises.readFile(file, "utf8"));
  return sanitizeState(parsed, projectDir);
}

export function saveState(state, projectDir = resolveProjectDir(), sessionId = state?.session?.id || "local") {
  const id = normalizedSessionId(sessionId);
  const file = statePath(projectDir, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const safe = sanitizeState(state, projectDir);
  safe.session.id = id;
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(safe, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, file);
  return safe;
}

export function updateState(projectDir, updater, sessionId = "local") {
  const current = loadState(projectDir, sessionId);
  const next = updater(structuredClone(current)) ?? current;
  return saveState(next, projectDir, sessionId);
}

export function resetState(projectDir = resolveProjectDir(), sessionId = "local") {
  return saveState(defaultState(projectDir), projectDir, sessionId);
}

export function listStates(projectDir = resolveProjectDir()) {
  try {
    return fs.readdirSync(sessionsDir(projectDir), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => {
        try {
          return sanitizeState(JSON.parse(fs.readFileSync(path.join(sessionsDir(projectDir), entry.name), "utf8")), projectDir);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  } catch (error) {
    if (error?.code !== "ENOENT") console.error(`[hoop] Could not list sessions: ${error.message}`);
    return [];
  }
}

export function latestState(projectDir = resolveProjectDir()) {
  return listStates(projectDir)[0] || loadState(projectDir, "local");
}

export function stateForDecision(projectDir, decisionId) {
  return listStates(projectDir).find((state) =>
    state.pendingDecision?.id === decisionId || state.lastDecision?.decisionId === decisionId
  ) || null;
}
