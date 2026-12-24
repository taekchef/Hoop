import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { captureIntent } from "../core/mission.mjs";
import { checkDirection, events } from "../core/service.mjs";
import { listStates, loadState, updateState } from "../core/storage.mjs";
import { cleanText, redactSecrets } from "../core/utils.mjs";
import { loadAnalyzerSettings } from "../core/analyzer.mjs";

const wrapperTags = /<(?:system-reminder|local-command-caveat|command-name|command-message|command-args|local-command-stdout)\b[^>]*>[\s\S]*?<\/(?:system-reminder|local-command-caveat|command-name|command-message|command-args|local-command-stdout)>/g;

// Only public user and assistant text messages are observed.
// Internal thinking/reasoning, tool_use arguments, tool_result outputs, meta prompts, and sidechains never enter Hoop.
export function claudeEvent(record, id) {
  if (!record || typeof record !== "object") return null;
  if (record.isMeta === true || record.isSidechain === true) return null;
  if (!["user", "assistant"].includes(record.type)) return null;
  const message = record.message;
  if (!message || typeof message !== "object") return null;
  const role = message.role || record.type;
  if (!["user", "assistant"].includes(role)) return null;

  let rawText = "";
  let hasToolUse = false;
  if (typeof message.content === "string") {
    rawText = message.content;
  } else if (Array.isArray(message.content)) {
    const parts = [];
    for (const block of message.content) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "tool_use") {
        hasToolUse = true;
        continue;
      }
      if (block.type === "text" && typeof block.text === "string") {
        parts.push(block.text);
      }
    }
    rawText = parts.join("\n");
  } else {
    return null;
  }

  const text = cleanText(redactSecrets(rawText.replace(wrapperTags, "")), 2200);
  if (!text) return null;
  const final = role === "assistant" && (message.stop_reason === "end_turn" || (message.stop_reason && message.stop_reason !== "tool_use" && !hasToolUse));
  return {
    id,
    role: role === "user" ? "human" : "assistant",
    text,
    at: record.timestamp || new Date().toISOString(),
    kind: "message",
    final: Boolean(final)
  };
}

export function claudeProjectsDirectory() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
}

async function readSessionMeta(file) {
  let buffer = Buffer.alloc(0);
  let linesRead = 0;
  let cwd = "";
  let sessionId = "";
  let title = "";
  try {
    for await (const chunk of fs.createReadStream(file, { end: 1_048_576 })) {
      buffer = Buffer.concat([buffer, chunk]);
      let end;
      while ((end = buffer.indexOf(10)) >= 0) {
        const line = buffer.subarray(0, end).toString("utf8").trim();
        buffer = buffer.subarray(end + 1);
        linesRead++;
        if (!line) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (!cwd && typeof record.cwd === "string" && path.isAbsolute(record.cwd)) cwd = record.cwd;
        if (!sessionId && typeof record.sessionId === "string" && record.sessionId.trim()) sessionId = record.sessionId.trim();
        if (!title && record.type === "summary" && typeof record.summary === "string") {
          title = cleanText(redactSecrets(record.summary), 180);
        }
        if ((cwd && sessionId) || linesRead >= 40) break;
      }
      if ((cwd && sessionId) || linesRead >= 40) break;
    }
  } catch {
    return null;
  }
  if (!cwd) return null;
  return {
    cwd,
    id: sessionId || path.basename(file, ".jsonl"),
    title
  };
}

async function recentClaudeSessionFiles(projectsRoot, now = new Date()) {
  const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const entries = [];
  let dirs;
  try {
    dirs = await fs.promises.readdir(projectsRoot, { withFileTypes: true });
  } catch (e) {
    if (["ENOENT", "ENOTDIR", "EACCES"].includes(e.code)) return [];
    throw e;
  }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const folder = path.join(projectsRoot, dir.name);
    let files;
    try {
      files = await fs.promises.readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
      const fullPath = path.join(folder, file.name);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (stat.mtimeMs >= cutoff) entries.push({ path: fullPath, mtimeMs: stat.mtimeMs });
      } catch {
        continue;
      }
    }
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries.map((entry) => entry.path);
}

export async function discoverClaudeProjects(projectsRoot = claudeProjectsDirectory(), now = new Date()) {
  const projects = new Map();
  for (const file of await recentClaudeSessionFiles(projectsRoot, now)) {
    const meta = await readSessionMeta(file);
    if (!meta || !path.isAbsolute(meta.cwd || "")) continue;
    try {
      const root = await fs.promises.realpath(meta.cwd);
      if (!projects.has(root) && (await fs.promises.stat(root)).isDirectory()) {
        projects.set(root, { name: path.basename(root), path: root });
      }
    } catch (e) {
      if (!["ENOENT", "ENOTDIR", "EACCES"].includes(e.code)) throw e;
    }
  }
  return [...projects.values()].slice(0, 20);
}

export async function readClaudeEvents(file, cursor = 0) {
  const size = (await fs.promises.stat(file)).size;
  if (size < cursor) throw new Error("Claude Code 任务记录被替换，请重新连接此任务。");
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
        const text = line.toString("utf8").trim();
        if (text) {
          let record;
          try {
            record = JSON.parse(text);
          } catch {
            // Fail open on malformed lines so one bad record does not break observation.
            skipping = false;
            continue;
          }
          const event = claudeEvent(record, String(offset));
          if (event) found.push(event);
        }
      }
      skipping = false;
    }
    // Tool results can contain megabytes of source; skip oversized records without buffering them.
    if (buffer.length > 1_048_576) {
      offset += buffer.length;
      buffer = Buffer.alloc(0);
      skipping = true;
    }
  }
  return { events: found, cursor: completeOffset };
}

export function ingestClaudeEvents(projectDir, sessionId, batch) {
  return updateState(projectDir, (state) => {
    for (const event of batch.events) {
      if (Number(event.id) <= state.observation.cursor) continue;
      if (event.kind === "message") {
        if (event.role === "human") captureIntent(state, event.text, "claude-local", { sessionId, host: "claude", newTask: !state.mission.raw });
        const evidence = [...state.observation.evidence, event];
        const human = evidence.filter((e) => e.role === "human");
        state.observation.evidence = [...human.slice(0, 1), ...human.slice(1).slice(-3), ...evidence.filter((e) => e.role === "assistant").slice(-6)];
        state.mission.summary = cleanText(human[0]?.text, 180);
        state.mission.constraints = [];
        if (event.role === "assistant") state.trajectory.summary = event.text;
        state.observation.sleeping = Boolean(event.final);
        state.observation.activity = event.final ? "idle" : "running";
      }
      state.observation.lastEventAt = event.at || new Date().toISOString();
    }
    state.observation.source = "claude-local";
    state.observation.cursor = Math.max(state.observation.cursor, batch.cursor);
    state.session.host = "claude";
    state.updatedAt = state.observation.lastEventAt || state.updatedAt;
    return state;
  }, sessionId);
}

export function createClaudeObserver(projectDir, options = {}) {
  const canonicalProject = fs.realpathSync(projectDir);
  const projectsRoot = options.claudeProjectsRoot || options.projectsRoot || claudeProjectsDirectory();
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
    const candidates = await recentClaudeSessionFiles(projectsRoot, now);
    candidates.push(...changedFiles);
    changedFiles.clear();
    for (const state of listStates(projectDir)) {
      const file = state.observation.file;
      if (state.observation.source === "claude-local" && file && file.startsWith(path.resolve(projectsRoot) + path.sep) && fs.existsSync(file)) {
        candidates.push(file);
      }
    }
    for (const file of new Set(candidates)) {
      if (inspected.has(file)) continue;
      const meta = await readSessionMeta(file);
      if (meta) inspected.add(file);
      if (!meta || !meta.id) continue;
      let root;
      try { root = await fs.promises.realpath(meta.cwd || "/"); } catch { continue; }
      if (root !== canonicalProject) continue;
      files.set(file, meta.id);
      if (meta.title) titles.set(meta.id, meta.title);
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
      if (!watcher && fs.existsSync(projectsRoot)) {
        try {
          watcher = fs.watch(projectsRoot, { recursive: true }, (_event, filename) => {
            if (!enabled || stopped || !filename) return;
            const file = path.resolve(projectsRoot, String(filename));
            if (file.startsWith(path.resolve(projectsRoot) + path.sep) && file.endsWith(".jsonl") && fs.existsSync(file)) {
              changedFiles.add(file);
              scannedAt = 0;
            }
          });
          watcher.on("error", (e) => { error = e.message; watcher.close(); watcher = undefined; });
        } catch (e) {
          error = e.message;
        }
      }
      if (Date.now() - scannedAt > 5000) { await discover(); scannedAt = Date.now(); }
      let lastFileError = "";
      for (const [file, sessionId] of files) {
        if (!enabled || stopped) break;
        try {
          const current = loadState(projectDir, sessionId);
          if (current.observation.file !== file || (titles.has(sessionId) && current.session.title !== titles.get(sessionId))) {
            publish(updateState(projectDir, (state) => {
              state.observation.file = file;
              state.observation.source = state.observation.source || "claude-local";
              state.session.host = state.session.host || "claude";
              if (titles.has(sessionId)) state.session.title = titles.get(sessionId);
              return state;
            }, sessionId));
          }
          if (current.muted) { analyses.get(sessionId)?.controller.abort(); continue; }
          const batch = await readClaudeEvents(file, current.observation.cursor);
          if (!enabled || stopped) break;
          if (loadState(projectDir, sessionId).muted) continue;
          const state = batch.cursor !== current.observation.cursor ? ingestClaudeEvents(projectDir, sessionId, batch) : current;
          if (batch.events.length) publish(state);
          void check(state)?.catch((e) => { error = e.message; });
        } catch (e) {
          lastFileError = e.message;
        }
      }
      error = lastFileError;
    } catch (e) {
      error = e.message;
    } finally {
      scanning = false;
    }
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
      if (!enabled || state.muted || state.observation.source !== "claude-local") throw new Error("请先开启这项任务的观察。");
      if (state.pendingDecision || analyses.has(sessionId)) throw new Error("请先处理当前提醒或等待检查完成。");
      const last = state.observation.evidence.filter((e) => e.role === "assistant").at(-1);
      const human = state.observation.evidence.filter((e) => e.role === "human").at(-1);
      if (!last || Number(last.id) < Number(human?.id)) throw new Error("请等待助手回复最新要求。");
      return check(state, true);
    },
    status: () => ({ enabled, available: fs.existsSync(projectsRoot), sessions: files.size, error, observe: "public-messages", steering: "manual" }),
    setEnabled(value) {
      enabled = value === true;
      if (options.persistConfig !== false) {
        fs.mkdirSync(path.dirname(configFile), { recursive: true });
        const temporary = `${configFile}.tmp-${process.pid}`;
        fs.writeFileSync(temporary, JSON.stringify({ enabled }), { mode: 0o600 });
        fs.renameSync(temporary, configFile);
      }
      if (!enabled) for (const job of analyses.values()) job.controller.abort();
      else void scan();
      return this.status();
    },
    close() { stopped = true; clearInterval(timer); watcher?.close(); events.off("state", onState); for (const job of analyses.values()) job.controller.abort(); }
  };
}
