import fs from "node:fs";
import path from "node:path";
import { defaultState, sanitizeState } from "./state.mjs";

export function resolveProjectDir(candidate = process.env.HOOP_PROJECT_DIR || process.cwd()) {
  return path.resolve(candidate);
}

export function statePath(projectDir = resolveProjectDir()) {
  return path.join(projectDir, ".hoop", "state.json");
}

export function loadState(projectDir = resolveProjectDir()) {
  const file = statePath(projectDir);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return sanitizeState(parsed, projectDir);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      console.error(`[hoop] Could not read ${file}: ${error.message}`);
    }
    return defaultState(projectDir);
  }
}

export function saveState(state, projectDir = resolveProjectDir()) {
  const file = statePath(projectDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const safe = sanitizeState(state, projectDir);
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(safe, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
  return safe;
}

export function updateState(projectDir, updater) {
  const current = loadState(projectDir);
  const next = updater(structuredClone(current)) ?? current;
  return saveState(next, projectDir);
}

export function resetState(projectDir = resolveProjectDir()) {
  return saveState(defaultState(projectDir), projectDir);
}
