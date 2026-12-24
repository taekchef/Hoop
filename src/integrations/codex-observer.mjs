import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { captureIntent } from "../core/mission.mjs";
import { checkDirection, events } from "../core/service.mjs";
import { listStates, loadState, updateState } from "../core/storage.mjs";
import { cleanText, redactSecrets } from "../core/utils.mjs";
import { loadAnalyzerSettings } from "../core/analyzer.mjs";

const contextPrefix = /^(?:# AGENTS\.md instructions|<environment_context>|<recommended_plugins>|<permissions instructions>|<turn_aborted>)/;

// Only public messages are observed. Reasoning, tool arguments and tool output never enter Hoop.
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
        if (event.role === "human") captureIntent(state, event.text, "codex-local", { sessionId, host: "codex", newTask: !state.mission.raw });
        const evidence = [...state.observation.evidence, event];
        const human = evidence.filter((e) => e.role === "human");
        state.observation.evidence = [...human.slice(0, 1), ...human.slice(1).slice(-3), ...evidence.filter((e) => e.role === "assistant").slice(-6)];
        state.mission.summary = cleanText(human[0]?.text, 180);
        state.mission.constraints = [];
        if (event.role === "assistant") state.trajectory.summary = event.text;
        state.observation.sleeping = Boolean(event.final);
        state.observation.activity = event.final ? "idle" : "running";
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
  const resolvedSessionsRoot = path.resolve(sessionsRoot);
  const configFile = path.join(projectDir, ".hoop", "observer.json");
  let enabled = false;
  if (!options.startPaused) {
    try { enabled = JSON.parse(fs.readFileSync(configFile, "utf8")).enabled === true; } catch {}
  }
  let stopped = false;
  let error = "";
  let discoveredOnce = false;
  let activeScan = null;
  let dirtyTimer = null;
  const files = new Map();
  const inspected = new Set();
  const analyses = new Map();
  const allIndexTitles = new Map();
  const sessionCache = new Map();
  const dirtyFiles = new Set();
  const queuedTimers = new Map();
  let indexState = { mtimeMs: 0, size: 0, offset: 0 };
  let watcher;
  const publish = (state) => events.emit("state", state);

  const cacheFromState = (state) => {
    if (!state?.session?.id) return null;
    const entry = {
      file: state.observation.file || "",
      cursor: state.observation.cursor || 0,
      muted: Boolean(state.muted),
      title: state.session.title || "",
      queued: Boolean(state.observation.queued)
    };
    sessionCache.set(state.session.id, entry);
    return entry;
  };

  const clearQueuedTimer = (sessionId) => {
    const timer = queuedTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      queuedTimers.delete(sessionId);
    }
  };

  const clearAllQueuedTimers = () => {
    for (const timer of queuedTimers.values()) clearTimeout(timer);
    queuedTimers.clear();
  };

  async function inspectCandidate(file) {
    if (files.has(file) || inspected.has(file)) return;
    let meta;
    try { meta = await metadata(file); } catch { return; }
    if (meta) inspected.add(file);
    if (!meta || !["cli", "vscode"].includes(meta.source) || !meta.id) return;
    let root;
    try { root = await fs.promises.realpath(meta.cwd || "/"); } catch { return; }
    if (root !== canonicalProject) return;
    files.set(file, meta.id);
  }

  async function syncSessionIndex() {
    const indexFile = path.join(path.dirname(sessionsRoot), "session_index.jsonl");
    let stat;
    try {
      stat = await fs.promises.stat(indexFile);
    } catch (e) {
      if (e.code === "ENOENT") {
        indexState = { mtimeMs: 0, size: 0, offset: 0 };
        allIndexTitles.clear();
        return false;
      }
      throw e;
    }
    if (stat.mtimeMs === indexState.mtimeMs && stat.size === indexState.size) return false;
    if (stat.size < indexState.offset) {
      indexState.offset = 0;
      allIndexTitles.clear();
    }
    let updated = false;
    if (stat.size > indexState.offset) {
      let buffer = Buffer.alloc(0);
      let offset = indexState.offset;
      let completeOffset = indexState.offset;
      for await (const chunk of fs.createReadStream(indexFile, { start: indexState.offset, end: stat.size - 1 })) {
        buffer = Buffer.concat([buffer, chunk]);
        let end;
        while ((end = buffer.indexOf(10)) >= 0) {
          const line = buffer.subarray(0, end).toString("utf8");
          offset += end + 1;
          completeOffset = offset;
          buffer = buffer.subarray(end + 1);
          let entry;
          try { entry = JSON.parse(line); } catch { continue; }
          if (entry?.id && entry.thread_name) {
            const title = cleanText(redactSecrets(entry.thread_name), 180);
            if (allIndexTitles.get(entry.id) !== title) {
              allIndexTitles.set(entry.id, title);
              updated = true;
            }
          }
        }
      }
      if (buffer.length > 0) {
        try {
          const entry = JSON.parse(buffer.toString("utf8"));
          if (entry?.id && entry.thread_name) {
            const title = cleanText(redactSecrets(entry.thread_name), 180);
            if (allIndexTitles.get(entry.id) !== title) {
              allIndexTitles.set(entry.id, title);
              updated = true;
            }
          }
          completeOffset += buffer.length;
        } catch {}
      }
      indexState.offset = completeOffset;
    }
    indexState.mtimeMs = stat.mtimeMs;
    indexState.size = stat.size;
    return updated;
  }

  function ensureWatcher() {
    if (watcher || !enabled || stopped || !fs.existsSync(sessionsRoot)) return;
    try {
      watcher = fs.watch(sessionsRoot, { recursive: true }, (_event, filename) => {
        if (!enabled || stopped || !filename) return;
        const file = path.resolve(sessionsRoot, String(filename));
        if (file.startsWith(resolvedSessionsRoot + path.sep) && file.endsWith(".jsonl") && fs.existsSync(file)) {
          dirtyFiles.add(file);
          scheduleDirtyScan();
        }
      });
      watcher.on("error", (e) => {
        error = e.message;
        try { watcher.close(); } catch {}
        watcher = undefined;
      });
    } catch (e) {
      error = e.message;
      watcher = undefined;
    }
  }

  async function discover() {
    const now = options.now?.() || new Date();
    const candidates = await recentSessionFiles(sessionsRoot, now);
    for (const file of dirtyFiles) candidates.push(file);
    // Recently created tasks plus known older tasks, including after restarting Hoop.
    if (!discoveredOnce) {
      discoveredOnce = true;
      for (const state of listStates(projectDir)) {
        cacheFromState(state);
        const file = state.observation.file;
        if (file && file.startsWith(resolvedSessionsRoot + path.sep) && fs.existsSync(file)) candidates.push(file);
      }
    } else {
      for (const cached of sessionCache.values()) {
        const file = cached.file;
        if (file && file.startsWith(resolvedSessionsRoot + path.sep) && fs.existsSync(file)) candidates.push(file);
      }
    }
    for (const file of new Set(candidates)) {
      if (!enabled || stopped) break;
      await inspectCandidate(file);
    }
    await syncSessionIndex();
  }

  function check(state, force = false) {
    if (!state.mission.raw || state.pendingDecision || state.muted) {
      clearQueuedTimer(state.session.id);
      return;
    }
    const last = state.observation.evidence.filter((e) => e.role === "assistant").at(-1);
    if (!last) return;
    const human = state.observation.evidence.filter((e) => e.role === "human").at(-1);
    if (Number(last.id) < Number(human?.id)) {
      clearQueuedTimer(state.session.id);
      analyses.get(state.session.id)?.controller.abort();
      return;
    }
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
    const debounceMs = options.debounceMs ?? 4000;
    const checkIntervalMs = options.checkIntervalMs ?? 60_000;
    const debounceRemaining = debounceMs - (Date.now() - Date.parse(last.at));
    const intervalRemaining = checkIntervalMs - (Date.now() - (state.observation.lastCheckAt || 0));
    const waiting = !force && config.mode === "model" && !last.final && !state.observation.sleeping && (
      debounceRemaining > 0 || intervalRemaining > 0
    );
    if (waiting) {
      if (!state.observation.queued) publish(updateState(projectDir, (s) => { s.observation.queued = true; return s; }, state.session.id));
      clearQueuedTimer(state.session.id);
      const delay = Math.max(20, debounceRemaining, intervalRemaining);
      const timer = setTimeout(() => {
        queuedTimers.delete(state.session.id);
        if (!enabled || stopped) return;
        const fresh = loadState(projectDir, state.session.id);
        cacheFromState(fresh);
        void check(fresh)?.catch((e) => { error = e.message; });
      }, delay);
      timer.unref?.();
      queuedTimers.set(state.session.id, timer);
      return;
    }
    clearQueuedTimer(state.session.id);
    const controller = new AbortController();
    const job = { key, controller, mission: state.mission.updatedAt };
    analyses.set(state.session.id, job);
    const updated = updateState(projectDir, (current) => {
      current.observation.checkedId = key;
      current.observation.lastCheckAt = Date.now();
      current.observation.queued = false;
      return current;
    }, state.session.id);
    cacheFromState(updated);
    return checkDirection(projectDir, { observed: true, direction: last.text, evidence: state.observation.evidence, signal: controller.signal }, state.session.id)
      .catch((e) => { error = e.message; throw e; })
      .finally(() => {
        if (controller.signal.aborted) {
          const cleared = updateState(projectDir, (s) => { if (s.observation.checkedId === key) s.observation.checkedId = ""; return s; }, state.session.id);
          cacheFromState(cleared);
        }
        if (analyses.get(state.session.id) === job) analyses.delete(state.session.id);
      });
  }

  async function processFile(file, sessionId, { checkUnchanged = false } = {}) {
    if (!enabled || stopped) return;
    let cached = sessionCache.get(sessionId);
    if (!cached) {
      cached = cacheFromState(loadState(projectDir, sessionId));
    }
    const desiredTitle = allIndexTitles.get(sessionId);
    if (cached.file !== file || (desiredTitle && cached.title !== desiredTitle)) {
      const updated = updateState(projectDir, (state) => {
        state.observation.file = file;
        if (desiredTitle) state.session.title = desiredTitle;
        return state;
      }, sessionId);
      cached = cacheFromState(updated);
      publish(updated);
    }
    if (cached.muted) {
      analyses.get(sessionId)?.controller.abort();
      clearQueuedTimer(sessionId);
      return;
    }
    const batch = await readCodexEvents(file, cached.cursor);
    if (!enabled || stopped) return;
    if (sessionCache.get(sessionId)?.muted) return;
    if (batch.cursor !== cached.cursor) {
      const state = ingestCodexEvents(projectDir, sessionId, batch);
      cacheFromState(state);
      if (batch.events.length) publish(state);
      void check(state)?.catch((e) => { error = e.message; });
    } else if (checkUnchanged && cached.queued) {
      const state = loadState(projectDir, sessionId);
      cacheFromState(state);
      void check(state)?.catch((e) => { error = e.message; });
    }
  }

  function scheduleDirtyScan() {
    if (!enabled || stopped) return;
    if (dirtyTimer) clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(() => {
      dirtyTimer = null;
      void runScan("dirty");
    }, options.watchDebounceMs ?? 60);
    dirtyTimer.unref?.();
  }

  async function runScan(mode = "full") {
    if (!enabled || stopped) return;
    if (activeScan) {
      if (mode === "dirty") return;
      await activeScan;
      if (!enabled || stopped) return;
    }
    const work = (async () => {
      try {
        ensureWatcher();
        if (mode === "dirty") {
          const batch = [...dirtyFiles];
          dirtyFiles.clear();
          if (batch.length === 0) return;
          for (const file of batch) {
            if (!enabled || stopped) break;
            if (!files.has(file)) await inspectCandidate(file);
            const sessionId = files.get(file);
            if (!sessionId) continue;
            await processFile(file, sessionId);
          }
          error = "";
          return;
        }
        await discover();
        dirtyFiles.clear();
        for (const [file, sessionId] of files) {
          if (!enabled || stopped) break;
          await processFile(file, sessionId, { checkUnchanged: mode === "full" });
        }
        error = "";
      } catch (e) {
        error = e.message;
      }
    })();
    activeScan = work;
    try {
      await work;
    } finally {
      if (activeScan === work) activeScan = null;
      if (dirtyFiles.size > 0 && enabled && !stopped) scheduleDirtyScan();
    }
  }

  function scan() {
    return runScan("full");
  }

  const reconcileTimer = setInterval(() => void runScan("reconcile"), options.reconcileMs ?? 45_000);
  reconcileTimer.unref?.();

  const onState = (state) => {
    if (state.project.root !== projectDir) return;
    const prev = sessionCache.get(state.session.id);
    const next = cacheFromState(state);
    if (state.muted) {
      analyses.get(state.session.id)?.controller.abort();
      clearQueuedTimer(state.session.id);
    } else if (prev?.muted && !state.muted) {
      const file = next?.file || prev.file;
      if (file) {
        dirtyFiles.add(file);
        scheduleDirtyScan();
      }
    }
  };
  events.on("state", onState);
  void scan();
  return {
    scan,
    recheck(sessionId) {
      const state = loadState(projectDir, sessionId);
      cacheFromState(state);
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
      if (!enabled) {
        if (dirtyTimer) { clearTimeout(dirtyTimer); dirtyTimer = null; }
        clearAllQueuedTimers();
        for (const job of analyses.values()) job.controller.abort();
      } else {
        void scan();
      }
      return this.status();
    },
    close() {
      stopped = true;
      clearInterval(reconcileTimer);
      if (dirtyTimer) { clearTimeout(dirtyTimer); dirtyTimer = null; }
      clearAllQueuedTimers();
      if (watcher) { try { watcher.close(); } catch {} watcher = undefined; }
      events.off("state", onState);
      for (const job of analyses.values()) job.controller.abort();
    }
  };
}
