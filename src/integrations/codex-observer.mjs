import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { captureIntent } from "../core/mission.mjs";
import { captureGitBaselineSync } from "../core/git.mjs";
import { checkDirection, events } from "../core/service.mjs";
import { addChangedPaths, addToolAction } from "../core/state.mjs";
import { listStates, loadState, updateState } from "../core/storage.mjs";
import { cleanText, redactSecrets, unique } from "../core/utils.mjs";
import { loadAnalyzerSettings } from "../core/analyzer.mjs";

const contextPrefix = /^(?:# AGENTS\.md instructions|<environment_context>|<recommended_plugins>|<permissions instructions>|<turn_aborted>)/;
const READ_ONLY_TOOLS = new Set([
  "read_file", "view_file", "list_dir", "find_by_name", "grep_search", "grep",
  "glob", "search", "read", "ls", "cat", "web_search", "hoop_get_state"
]);
const READ_ONLY_SHELL_PREFIX = /^(?:ls|cat|head|tail|rg|grep|find|pwd|which|wc|stat|git\s+(?:status|log|diff|show|branch))\b/;
const MUTATING_SHELL_PATTERN = /(?:>>?|\bsed\s+-i|\brm\b|\bmv\b|\bcp\b|\btee\b|\bchmod\b|\btouch\b|\bmkdir\b|\bnpm\s+(?:i|install|uninstall|add|remove)\b|\byarn\s+(?:add|remove)\b|\bpnpm\s+(?:add|remove)\b|\bpip3?\s+install\b)/;

function extractPatchPaths(text) {
  const paths = [];
  for (const match of String(text || "").matchAll(/^\*\*\*\s+(?:Update|Add|Delete|Move to)\s+File:\s+(.+)$/gm)) {
    const filePath = cleanText(redactSecrets(match[1]), 200);
    if (filePath) paths.push(filePath);
  }
  return paths;
}

function extractCommandPaths(command) {
  const paths = [];
  for (const token of String(command || "").split(/\s+/)) {
    const cleaned = token.replace(/^['"`]|['"`,;]+$/g, "");
    if (!cleaned || cleaned.startsWith("-") || cleaned.includes("://")) continue;
    if (/(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|Gemfile|composer\.json)$/.test(cleaned)
      || (/^[A-Za-z0-9_./-]+\/[A-Za-z0-9_.-]+$/.test(cleaned) && !cleaned.startsWith("/dev/"))) {
      paths.push(cleanText(redactSecrets(cleaned), 200));
    }
  }
  return paths;
}

function isReadOnlyAction(toolName, commandText) {
  const lower = String(toolName || "").toLowerCase();
  if (READ_ONLY_TOOLS.has(lower)) return true;
  if (["shell", "shell_command", "exec_command", "bash", "local_shell_call", "run_command"].includes(lower)) {
    const cmd = String(commandText || "").trim();
    if (!cmd) return true;
    return READ_ONLY_SHELL_PREFIX.test(cmd) && !MUTATING_SHELL_PATTERN.test(cmd);
  }
  return false;
}

function parseToolCall(toolName, rawArgs, callId, id, timestamp) {
  const name = cleanText(redactSecrets(toolName || "tool"), 80) || "tool";
  let parsed = rawArgs;
  if (typeof rawArgs === "string" && rawArgs.trim().startsWith("{")) {
    try { parsed = JSON.parse(rawArgs); } catch { parsed = rawArgs; }
  }
  const paths = [];
  let commandText = "";
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    for (const key of ["file_path", "filePath", "path", "target_file", "targetFile"]) {
      if (typeof parsed[key] === "string" && parsed[key].trim()) paths.push(cleanText(redactSecrets(parsed[key]), 200));
    }
    for (const key of ["paths", "files"]) {
      if (Array.isArray(parsed[key])) {
        for (const item of parsed[key]) {
          if (typeof item === "string" && item.trim()) paths.push(cleanText(redactSecrets(item), 200));
        }
      }
    }
    if (typeof parsed.patch === "string") paths.push(...extractPatchPaths(parsed.patch));
    if (typeof parsed.input === "string") paths.push(...extractPatchPaths(parsed.input));
    const rawCmd = parsed.cmd ?? parsed.command;
    if (Array.isArray(rawCmd)) commandText = rawCmd.map(String).join(" ");
    else if (typeof rawCmd === "string") commandText = rawCmd;
  } else if (typeof rawArgs === "string") {
    const patchPaths = extractPatchPaths(rawArgs);
    if (patchPaths.length) paths.push(...patchPaths);
    else if (["shell", "shell_command", "exec_command", "bash", "local_shell_call"].includes(name.toLowerCase())) {
      commandText = rawArgs;
    }
  } else if (Array.isArray(rawArgs)) {
    commandText = rawArgs.map(String).join(" ");
  }

  if (commandText) paths.push(...extractCommandPaths(commandText));
  const uniquePaths = unique(paths).slice(0, 8);
  const readOnly = isReadOnlyAction(name, commandText);
  const redactedCmd = commandText ? cleanText(redactSecrets(commandText), 140) : "";
  const summary = cleanText(
    redactedCmd
      ? `${name}: ${redactedCmd}`
      : uniquePaths.length
        ? `${name}: ${uniquePaths.join(", ")}`
        : name,
    180
  );
  return {
    id,
    kind: "tool_action",
    toolName: name,
    ...(callId ? { callId: cleanText(callId, 80) } : {}),
    paths: uniquePaths,
    summary,
    readOnly,
    at: timestamp
  };
}

// Public messages and redacted tool-call metadata are observed. Reasoning, raw tool outputs, and full source never enter Hoop.
export function codexEvent(record, id) {
  const value = record.payload || {};
  if (record.type === "response_item" && value.type === "message") {
    if (!["user", "assistant"].includes(value.role) || value.channel === "analysis") return null;
    const text = cleanText(redactSecrets((value.content || []).filter((c) => ["input_text", "output_text", "text"].includes(c.type) && !contextPrefix.test(String(c.text || "").trim())).map((c) => c.text).join("\n"))
      .replace(/<in-app-browser-context\b[^>]*>[\s\S]*?<\/in-app-browser-context>/g, "")
      .replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g, "")
      .replace(/^\s*## My request:\s*/, ""), 2200);
    if (!text) return null;
    return { id, role: value.role === "user" ? "human" : "assistant", text, at: record.timestamp, kind: "message", final: value.role === "assistant" && value.channel === "final" };
  }
  if (record.type === "response_item" && value.type === "function_call") {
    return parseToolCall(value.name, value.arguments, value.call_id, id, record.timestamp);
  }
  if (record.type === "response_item" && value.type === "custom_tool_call") {
    return parseToolCall(value.name, value.input, value.call_id, id, record.timestamp);
  }
  if (record.type === "response_item" && value.type === "local_shell_call") {
    return parseToolCall("shell", value.action?.command ?? value.command, value.call_id, id, record.timestamp);
  }
  if (record.type === "event_msg" && ["task_started", "task_complete", "turn_aborted"].includes(value.type)) {
    return { id, kind: value.type === "task_started" ? "start" : "sleep", at: record.timestamp };
  }
  return null;
}

async function metadata(file) {
  let buffer = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file, { end: 1_048_576 })) {
    buffer = Buffer.concat([buffer, chunk]);
    const end = buffer.indexOf(10);
    if (end < 0) continue;
    const record = JSON.parse(buffer.subarray(0, end).toString());
    return record.type === "session_meta" ? record.payload : null;
  }
  if (buffer.length > 1_048_576) throw new Error("Codex 任务头超过读取上限，尚未读取该任务。");
  return null;
}

const sessionsDirectory = () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "sessions");

async function recentSessionFiles(sessionsRoot, now = new Date()) {
  const candidates = [];
  for (let day = -1; day < 7; day++) {
    const date = new Date(now); date.setDate(date.getDate() - day);
    const folder = path.join(sessionsRoot, String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0"));
    try { for (const name of await fs.promises.readdir(folder)) if (name.endsWith(".jsonl")) candidates.push(path.join(folder, name)); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  return candidates.sort().reverse();
}

export async function discoverCodexProjects(sessionsRoot = sessionsDirectory()) {
  const projects = new Map();
  for (const file of await recentSessionFiles(sessionsRoot)) {
    const meta = await metadata(file);
    if (!meta || !["cli", "vscode"].includes(meta.source) || !path.isAbsolute(meta.cwd || "")) continue;
    try {
      const root = await fs.promises.realpath(meta.cwd);
      if (!projects.has(root) && (await fs.promises.stat(root)).isDirectory()) projects.set(root, { name: path.basename(root), path: root });
    } catch (e) { if (!["ENOENT", "ENOTDIR", "EACCES"].includes(e.code)) throw e; }
  }
  return [...projects.values()].slice(0, 20);
}

export async function readCodexEvents(file, cursor = 0) {
  const size = (await fs.promises.stat(file)).size;
  if (size < cursor) throw new Error("任务记录被替换，请重新连接此任务。");
  if (size === cursor) return { events: [], cursor };
  let buffer = Buffer.alloc(0);
  let offset = cursor;
  let completeOffset = cursor;
  let skipping = false;
  const found = [];
  for await (const chunk of fs.createReadStream(file, { start: cursor, end: size - 1 })) {
    buffer = Buffer.concat([buffer, chunk]);
    let end;
    while ((end = buffer.indexOf(10)) >= 0) {
      const line = buffer.subarray(0, end);
      offset += end + 1;
      completeOffset = offset;
      buffer = buffer.subarray(end + 1);
      if (!skipping) {
        let record;
        try { record = JSON.parse(line.toString("utf8")); } catch { throw new Error("任务记录格式无法识别；已停止读取，原任务不受影响。"); }
        const event = codexEvent(record, String(offset));
        if (event) found.push(event);
      }
      skipping = false;
    }
    // Tool results can contain megabytes of source; skip oversized records without buffering them.
    if (buffer.length > 1_048_576) { offset += buffer.length; buffer = Buffer.alloc(0); skipping = true; }
  }
  return { events: found, cursor: completeOffset };
}

export function ingestCodexEvents(projectDir, sessionId, batch) {
  return updateState(projectDir, (state) => {
    for (const event of batch.events) {
      if (Number(event.id) <= state.observation.cursor) continue;
      if (event.kind === "message") {
        const wasEmpty = !state.mission.raw;
        if (event.role === "human") {
          captureIntent(state, event.text, "codex-local", { sessionId, host: "codex", newTask: wasEmpty });
          if (wasEmpty) state.observation.gitBaseline = captureGitBaselineSync(projectDir);
        }
        const evidence = [...state.observation.evidence, event];
        const human = evidence.filter((e) => e.role === "human");
        state.observation.evidence = [...human.slice(0, 1), ...human.slice(1).slice(-3), ...evidence.filter((e) => e.role === "assistant").slice(-6)];
        state.mission.summary = cleanText(human[0]?.text, 180);
        state.mission.constraints = [];
        if (event.role === "assistant") state.trajectory.summary = event.text;
        state.observation.sleeping = Boolean(event.final);
        state.observation.activity = event.final ? "idle" : "running";
      } else if (event.kind === "tool_action") {
        addToolAction(state, event);
        if (!event.readOnly && event.paths?.length) addChangedPaths(state, event.paths);
        state.observation.sleeping = false;
        state.observation.activity = "running";
      } else {
        state.observation.sleeping = event.kind === "sleep";
        state.observation.activity = event.kind === "start" ? "running" : "idle";
      }
      state.observation.lastEventAt = event.at || new Date().toISOString();
    }
    state.observation.source = "codex-local";
    state.observation.cursor = Math.max(state.observation.cursor, batch.cursor);
    state.session.host = "codex";
    state.updatedAt = state.observation.lastEventAt || state.updatedAt;
    return state;
  }, sessionId);
}

export function createCodexObserver(projectDir, options = {}) {
  const canonicalProject = fs.realpathSync(projectDir);
  const sessionsRoot = options.sessionsRoot || sessionsDirectory();
  const configFile = path.join(projectDir, ".hoop", "observer.json");
  let enabled = false;
  if (!options.startPaused) {
    try { enabled = JSON.parse(fs.readFileSync(configFile, "utf8")).enabled === true; } catch {}
  }
  let scanning = false;
  let stopped = false;
  let error = "";
  let scannedAt = 0;
  const files = new Map();
  const inspected = new Set();
  const analyses = new Map();
  const titles = new Map();
  const changedFiles = new Set();
  let watcher;
  const publish = (state) => events.emit("state", state);

  async function discover() {
    const now = options.now?.() || new Date();
    const candidates = await recentSessionFiles(sessionsRoot, now);
    candidates.push(...changedFiles);
    changedFiles.clear();
    // Recently created tasks plus known older tasks, including after restarting Hoop.
    for (const state of listStates(projectDir)) {
      const file = state.observation.file;
      if (file && file.startsWith(path.resolve(sessionsRoot) + path.sep) && fs.existsSync(file)) candidates.push(file);
    }
    for (const file of new Set(candidates)) {
      if (inspected.has(file)) continue;
      const meta = await metadata(file);
      if (meta) inspected.add(file);
      if (!meta || !["cli", "vscode"].includes(meta.source) || !meta.id) continue;
      let root;
      try { root = await fs.promises.realpath(meta.cwd || "/"); } catch { continue; }
      if (root !== canonicalProject) continue;
      files.set(file, meta.id);
    }
    const ids = new Set(files.values());
    const indexFile = path.join(path.dirname(sessionsRoot), "session_index.jsonl");
    if (fs.existsSync(indexFile)) {
      for await (const line of readline.createInterface({ input: fs.createReadStream(indexFile), crlfDelay: Infinity })) {
        let entry; try { entry = JSON.parse(line); } catch { continue; }
        if (ids.has(entry.id) && entry.thread_name) titles.set(entry.id, cleanText(redactSecrets(entry.thread_name), 180));
      }
    }
  }

  function check(state, force = false) {
    if (!state.mission.raw || state.pendingDecision || state.muted) return;
    const last = state.observation.evidence.filter((e) => e.role === "assistant").at(-1);
    if (!last) return;
    const human = state.observation.evidence.filter((e) => e.role === "human").at(-1);
    if (Number(last.id) < Number(human?.id)) { analyses.get(state.session.id)?.controller.abort(); return; }
    if (!force && Date.now() - Date.parse(last.at) > 10 * 60_000) return;
    const config = loadAnalyzerSettings(projectDir);
    const key = `${last.id}:${state.mission.updatedAt}:${JSON.stringify(config)}`;
    if (!force && (state.observation.checkedId === key || analyses.get(state.session.id)?.key === key)) return;
    const running = analyses.get(state.session.id);
    if (running) {
      if (running.mission !== state.mission.updatedAt) running.controller.abort();
      return;
    }
    // Coalesce commentary; a completed turn is checked promptly. No automatic paid retries.
    const waiting = !force && config.mode === "model" && !last.final && !state.observation.sleeping && (
      Date.now() - Date.parse(last.at) < (options.debounceMs ?? 4000) ||
      Date.now() - (state.observation.lastCheckAt || 0) < (options.checkIntervalMs ?? 60_000)
    );
    if (waiting) {
      if (!state.observation.queued) publish(updateState(projectDir, (s) => { s.observation.queued = true; return s; }, state.session.id));
      return;
    }
    const controller = new AbortController();
    const job = { key, controller, mission: state.mission.updatedAt };
    analyses.set(state.session.id, job);
    updateState(projectDir, (current) => {
      current.observation.checkedId = key;
      current.observation.lastCheckAt = Date.now();
      current.observation.queued = false;
      return current;
    }, state.session.id);
    return checkDirection(projectDir, { observed: true, direction: last.text, evidence: state.observation.evidence, signal: controller.signal }, state.session.id)
      .catch((e) => { error = e.message; throw e; })
      .finally(() => {
        if (controller.signal.aborted) updateState(projectDir, (s) => { if (s.observation.checkedId === key) s.observation.checkedId = ""; return s; }, state.session.id);
        if (analyses.get(state.session.id) === job) analyses.delete(state.session.id);
      });
  }

  async function scan() {
    if (!enabled || stopped || scanning) return;
    scanning = true;
    try {
      if (!watcher && fs.existsSync(sessionsRoot)) {
        watcher = fs.watch(sessionsRoot, { recursive: true }, (_event, filename) => {
          if (!enabled || stopped || !filename) return;
          const file = path.resolve(sessionsRoot, String(filename));
          if (file.startsWith(path.resolve(sessionsRoot) + path.sep) && file.endsWith(".jsonl") && fs.existsSync(file)) {
            changedFiles.add(file); scannedAt = 0;
          }
        });
        watcher.on("error", (e) => { error = e.message; watcher.close(); watcher = undefined; });
      }
      if (Date.now() - scannedAt > 5000) { await discover(); scannedAt = Date.now(); }
      for (const [file, sessionId] of files) {
        if (!enabled || stopped) break;
        const current = loadState(projectDir, sessionId);
        if (current.observation.file !== file || (titles.has(sessionId) && current.session.title !== titles.get(sessionId))) {
          publish(updateState(projectDir, (state) => { state.observation.file = file; if (titles.has(sessionId)) state.session.title = titles.get(sessionId); return state; }, sessionId));
        }
        if (current.muted) { analyses.get(sessionId)?.controller.abort(); continue; }
        const batch = await readCodexEvents(file, current.observation.cursor);
        if (!enabled || stopped) break;
        if (loadState(projectDir, sessionId).muted) continue;
        const state = batch.cursor !== current.observation.cursor ? ingestCodexEvents(projectDir, sessionId, batch) : current;
        if (batch.events.length) publish(state);
        void check(state)?.catch((e) => { error = e.message; });
      }
      error = "";
    } catch (e) { error = e.message; }
    finally { scanning = false; }
  }

  const timer = setInterval(() => void scan(), 1000);
  const onState = (state) => {
    if (state.project.root === projectDir && state.muted) analyses.get(state.session.id)?.controller.abort();
  };
  events.on("state", onState);
  timer.unref?.();
  void scan();
  return {
    scan,
    recheck(sessionId) {
      const state = loadState(projectDir, sessionId);
      if (!enabled || state.muted || state.observation.source !== "codex-local") throw new Error("请先开启这项任务的观察。");
      if (state.pendingDecision || analyses.has(sessionId)) throw new Error("请先处理当前提醒或等待检查完成。");
      const last = state.observation.evidence.filter((e) => e.role === "assistant").at(-1);
      const human = state.observation.evidence.filter((e) => e.role === "human").at(-1);
      if (!last || Number(last.id) < Number(human?.id)) throw new Error("请等待助手回复最新要求。");
      return check(state, true);
    },
    status: () => ({ enabled, available: fs.existsSync(sessionsRoot), sessions: files.size, error, observe: "public-messages", steering: "manual" }),
    setEnabled(value) {
      enabled = value === true;
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      const temporary = `${configFile}.tmp-${process.pid}`;
      fs.writeFileSync(temporary, JSON.stringify({ enabled }), { mode: 0o600 });
      fs.renameSync(temporary, configFile);
      if (!enabled) for (const job of analyses.values()) job.controller.abort();
      else void scan();
      return this.status();
    },
    close() { stopped = true; clearInterval(timer); watcher?.close(); events.off("state", onState); for (const job of analyses.values()) job.controller.abort(); }
  };
}
