import crypto from "node:crypto";

export function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix = "event") {
  return `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
}

export function cleanText(value, max = 1200) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function redactSecrets(value) {
  return String(value ?? "").replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[密钥已隐藏]");
}

export function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

export function uniqueText(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const text = cleanText(item, 1200);
    if (!text) continue;
    const key = text
      .toLowerCase()
      .replace(/[.!?。！？;；:：]+$/g, "")
      .replace(/[’‘]/g, "'")
      .trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

export function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

export function slugify(value) {
  return cleanText(value, 80)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "project";
}

export function quoteShell(value, platform = process.platform) {
  const text = String(value);
  if (platform === "win32") {
    if (text && /^[A-Za-z0-9_./:@+,-]+$/.test(text)) return text;
    const escaped = text
      .replace(/(\\*)"/g, '$1$1\\"')
      .replace(/(\\+)$/, "$1$1");
    return `"${escaped}"`;
  }
  if (text && /^[A-Za-z0-9_./:@%+=,-]+$/.test(text)) return text;
  return `'${text.replace(/'/g, `'"'"'`)}'`;
}

export function parseFlag(args, name, fallback = undefined) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const next = args[index + 1];
  if (next === undefined || next.startsWith("--")) return true;
  return next;
}

export function hasFlag(args, name) {
  return args.includes(name);
}

export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
