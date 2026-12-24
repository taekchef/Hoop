import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cleanText, nowIso, redactSecrets } from "./utils.mjs";

const MAX_RULES = 40;
const MAX_RULE_CHARS = 280;
const LOCK_ATTEMPTS = 80;
const LOCK_WAIT_MS = 25;
const STALE_LOCK_MS = 30_000;
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

export function rulesPath(projectDir) {
  return path.join(path.resolve(projectDir), ".hoop", "rules.json");
}

function ruleKey(text) {
  return cleanText(redactSecrets(text), MAX_RULE_CHARS).toLowerCase();
}

export function stableRuleId(text) {
  const key = ruleKey(text);
  return `rule_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
}

export function normalizeRule(input, defaultSource = "human") {
  if (!input) return null;
  const rawText = typeof input === "string" ? input : input.text;
  const text = cleanText(redactSecrets(rawText), MAX_RULE_CHARS);
  if (!text) return null;
  const source = cleanText(typeof input === "object" && input.source ? input.source : defaultSource, 60) || defaultSource;
  const createdAt = typeof input === "object" && typeof input.createdAt === "string" && input.createdAt
    ? input.createdAt
    : nowIso();
  const id = typeof input === "object" && typeof input.id === "string" && /^rule_[a-zA-Z0-9_-]{6,32}$/.test(input.id)
    ? input.id
    : stableRuleId(text);
  return { id, text, source, createdAt };
}

function deduplicateRules(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const normalized = normalizeRule(item);
    if (!normalized) continue;
    const key = ruleKey(normalized.text);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result.slice(-MAX_RULES);
}

function readRulesFileRaw(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rules) ? parsed.rules : [];
    return { exists: true, rules: deduplicateRules(list) };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false, rules: [] };
    console.error(`[hoop] Could not read ${file}: ${error.message}`);
    return { exists: true, rules: [] };
  }
}

function writeRulesFileAtomic(file, rules) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = { version: 1, rules: deduplicateRules(rules) };
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, file);
  return payload.rules;
}

function readLegacySessionRules(projectDir) {
  const sessionsDir = path.join(path.resolve(projectDir), ".hoop", "sessions");
  try {
    const entries = fs.readdirSync(sessionsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"));
    const collected = [];
    for (const entry of entries) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(sessionsDir, entry.name), "utf8"));
        const rules = parsed?.memory?.rules;
        if (Array.isArray(rules) && rules.length) {
          for (const rule of rules) {
            const normalized = normalizeRule(rule, "legacy-session");
            if (normalized) collected.push(normalized);
          }
        }
      } catch {
        // Ignore unreadable session files during migration.
      }
    }
    collected.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return deduplicateRules(collected);
  } catch {
    return [];
  }
}

function tryClearStaleLock(lock) {
  try {
    const stat = fs.statSync(lock);
    const pid = Number(fs.readFileSync(lock, "utf8").trim());
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        return;
      } catch (error) {
        if (error.code === "ESRCH") {
          fs.unlinkSync(lock);
          return;
        }
      }
    }
    if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
      fs.unlinkSync(lock);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function withRulesLockSync(projectDir, fn) {
  const file = rulesPath(projectDir);
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    let handle;
    try {
      handle = fs.openSync(lock, "wx", 0o600);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      tryClearStaleLock(lock);
      Atomics.wait(sleepBuffer, 0, 0, LOCK_WAIT_MS);
      continue;
    }
    try {
      fs.writeFileSync(handle, String(process.pid));
      return fn(file);
    } finally {
      fs.closeSync(handle);
      try { fs.unlinkSync(lock); } catch {}
    }
  }
  throw new Error("项目规则正在更新，请稍后重试。");
}

async function withRulesLockAsync(projectDir, fn) {
  const file = rulesPath(projectDir);
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    let handle;
    try {
      handle = fs.openSync(lock, "wx", 0o600);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      tryClearStaleLock(lock);
      await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
      continue;
    }
    try {
      fs.writeFileSync(handle, String(process.pid));
      return fn(file);
    } finally {
      fs.closeSync(handle);
      try { fs.unlinkSync(lock); } catch {}
    }
  }
  throw new Error("项目规则正在更新，请稍后重试。");
}

function ensureMigratedLocked(projectDir, file) {
  const current = readRulesFileRaw(file);
  if (current.exists) return current.rules;
  const legacy = readLegacySessionRules(projectDir);
  if (!legacy.length) return [];
  return writeRulesFileAtomic(file, legacy);
}

export function loadProjectRules(projectDir) {
  const root = path.resolve(projectDir);
  const file = rulesPath(root);
  const current = readRulesFileRaw(file);
  if (current.exists) return current.rules;
  const legacy = readLegacySessionRules(root);
  if (!legacy.length) return [];
  return withRulesLockSync(root, (lockedFile) => ensureMigratedLocked(root, lockedFile));
}

function applyAddRule(projectDir, file, text, source) {
  const existing = ensureMigratedLocked(projectDir, file);
  const candidate = normalizeRule({ text, source, id: stableRuleId(text) }, source);
  if (!candidate) throw new Error("规则内容不能为空。");
  const key = ruleKey(candidate.text);
  const duplicate = existing.find((item) => ruleKey(item.text) === key);
  if (duplicate) {
    if (!fs.existsSync(file)) writeRulesFileAtomic(file, existing);
    return { rule: duplicate, rules: existing, added: false };
  }
  const next = writeRulesFileAtomic(file, [...existing, candidate]);
  const saved = next.find((item) => item.id === candidate.id) || candidate;
  return { rule: saved, rules: next, added: true };
}

function applyRemoveRule(projectDir, file, id) {
  const existing = ensureMigratedLocked(projectDir, file);
  const targetId = cleanText(id, 80);
  if (!targetId) return { ok: false, id: "", rules: existing };
  const nextList = existing.filter((item) => item.id !== targetId);
  if (nextList.length === existing.length) {
    return { ok: false, id: targetId, rules: existing };
  }
  const saved = writeRulesFileAtomic(file, nextList);
  return { ok: true, id: targetId, rules: saved };
}

export function addProjectRule(projectDir, text, source = "human") {
  const root = path.resolve(projectDir);
  return withRulesLockSync(root, (file) => applyAddRule(root, file, text, source));
}

export function addProjectRuleAsync(projectDir, text, source = "human") {
  const root = path.resolve(projectDir);
  return withRulesLockAsync(root, (file) => applyAddRule(root, file, text, source));
}

export function removeProjectRule(projectDir, id) {
  const root = path.resolve(projectDir);
  return withRulesLockSync(root, (file) => applyRemoveRule(root, file, id));
}

export function removeProjectRuleAsync(projectDir, id) {
  const root = path.resolve(projectDir);
  return withRulesLockAsync(root, (file) => applyRemoveRule(root, file, id));
}
