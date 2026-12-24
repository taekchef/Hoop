import fs from "node:fs";
import path from "node:path";

const dayKey = () => new Date().toLocaleDateString("en-CA");
const empty = () => ({ date: dayKey(), requests: 0, completed: 0, failed: 0, inputTokens: 0, outputTokens: 0, unreported: 0 });
const usagePath = (root) => path.join(root, ".hoop", "usage.json");

export function modelUsage(root) {
  try {
    const value = JSON.parse(fs.readFileSync(usagePath(root), "utf8"));
    if (typeof value.date !== "string" || ["requests", "completed", "failed", "inputTokens", "outputTokens", "unreported"].some((key) => !Number.isSafeInteger(value[key]) || value[key] < 0)) throw new Error("Invalid usage record");
    return value.date === dayKey() ? value : empty();
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("本地用量记录无法读取，当前用量未统计。");
    return empty();
  }
}

export function usageReport(root) {
  try { return { ...modelUsage(root), available: true }; }
  catch (error) { return { available: false, error: error.message }; }
}

async function updateUsage(root, change) {
  const file = usagePath(root);
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // The companion and MCP share one usage record without losing concurrent updates.
  for (let attempt = 0; attempt < 80; attempt++) {
    let handle;
    try { handle = fs.openSync(lock, "wx", 0o600); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const pid = Number(fs.readFileSync(lock, "utf8"));
        if (pid > 0) {
          try { process.kill(pid, 0); }
          catch (e) { if (e.code === "ESRCH") fs.unlinkSync(lock); }
        }
      } catch (e) { if (e.code !== "ENOENT") throw e; }
      await new Promise((resolve) => setTimeout(resolve, 25));
      continue;
    }
    try {
      fs.writeFileSync(handle, String(process.pid));
      const usage = modelUsage(root);
      change(usage);
      fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(usage), { mode: 0o600 });
      fs.renameSync(`${file}.tmp-${process.pid}`, file);
      return usage;
    } finally { fs.closeSync(handle); fs.unlinkSync(lock); }
  }
  throw new Error("用量记录正在更新，请稍后重试。");
}

export async function startModelRequest(root) {
  const usage = await updateUsage(root, (value) => {
    value.requests++;
  });
  return usage.date;
}

export function recordModelUsage(root, date, tokens, failed = false) {
  return updateUsage(root, (value) => {
    if (value.date !== date) return;
    value[failed ? "failed" : "completed"]++;
    if (tokens && [tokens.prompt_tokens, tokens.completion_tokens].every((n) => Number.isSafeInteger(n) && n >= 0)) {
      value.inputTokens += tokens.prompt_tokens;
      value.outputTokens += tokens.completion_tokens;
    } else value.unreported++;
  });
}
