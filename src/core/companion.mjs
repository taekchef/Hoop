import fs from "node:fs";
import path from "node:path";
import { resolveProjectDir } from "./storage.mjs";

const STALE_AFTER_MS = 15_000;

export function companionPath(projectDir = resolveProjectDir()) {
  return path.join(resolveProjectDir(projectDir), ".hoop", "companion.json");
}

export function writeCompanion(projectDir, info = {}) {
  const file = companionPath(projectDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = {
    pid: process.pid,
    url: String(info.url || ""),
    surface: String(info.surface || "overlay"),
    updatedAt: new Date().toISOString()
  };
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
  return payload;
}

export function clearCompanion(projectDir, pid = process.pid) {
  const file = companionPath(projectDir);
  try {
    const current = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Number(current.pid) === Number(pid)) fs.rmSync(file, { force: true });
  } catch (error) {
    if (error?.code !== "ENOENT") console.error(`[hoop] Could not clear ${file}: ${error.message}`);
  }
}

export function getCompanion(projectDir) {
  const file = companionPath(projectDir);
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    const updatedAt = Date.parse(value.updatedAt || "");
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > STALE_AFTER_MS) return null;
    if (Number.isInteger(Number(value.pid)) && Number(value.pid) > 0) {
      try {
        process.kill(Number(value.pid), 0);
      } catch {
        return null;
      }
    }
    return value;
  } catch {
    return null;
  }
}
