import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzerConfig,
  checkDirection,
  configureAnalyzer,
  decide,
  events,
  getState,
  reset,
  setIntent,
  setMuted,
  setStance,
  verifyAnalyzer
} from "./core/service.mjs";
import { clearCompanion, writeCompanion } from "./core/companion.mjs";
import { defaultState } from "./core/state.mjs";
import { listStates, loadState, readStateFile, resolveProjectDir, sessionsDir, statePath } from "./core/storage.mjs";
import { doctor, install, uninstall } from "./integrations/install.mjs";
import { createCodexObserver, discoverCodexProjects } from "./integrations/codex-observer.mjs";
import { usageReport } from "./core/usage.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  response.end(body);
}

function sendError(response, status, error) {
  sendJson(response, status, { error: error instanceof Error ? error.message : String(error) });
}

async function bodyJson(request, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

function serveStatic(response, pathname) {
  const requested = pathname === "/" ? "/overlay.html" : pathname;
  const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(publicDir, safePath);
  if (!file.startsWith(publicDir)) return false;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    const body = fs.readFileSync(file);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(file)] || "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": "no-store"
    });
    response.end(body);
    return true;
  } catch {
    return false;
  }
}

export function createHoopServer(options = {}) {
  let projectDir = resolveProjectDir(options.projectDir);
  let needsSelection = Boolean(options.needsSelection);
  let observer = createCodexObserver(projectDir, { ...options.observer, startPaused: needsSelection });
  const clients = new Set();
  let selectedSessionId = options.sessionId || "";
  let pinnedSession = Boolean(options.sessionId);
  let lastBroadcast = "";
  let lastSystemBroadcast = "";
  let emptyState = loadState(projectDir);
  let closed = false;

  const sessionCache = new Map();
  let sessionWatcher = null;
  let parentWatcher = null;
  let watchDebounceTimer = null;
  let activityTimer = null;
  const pendingWatchFiles = new Set();
  let pendingFullReload = false;

  const sessionFileKey = (dir, sessionId) => path.basename(statePath(dir, sessionId));

  const loadSessionCache = (dir) => {
    sessionCache.clear();
    for (const state of listStates(dir)) {
      if (state.session?.id) sessionCache.set(sessionFileKey(dir, state.session.id), state);
    }
  };

  const cachedStates = () => [...sessionCache.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const activity = (s) => s.observation.activity === "running" && Date.now() - Date.parse(s.observation.lastEventAt) > 10 * 60_000 ? "unknown" : s.observation.activity;
  const taskStates = (states = cachedStates()) => states.filter((s) => s.mission.raw && s.session.id !== "preview");
  const visibleState = (tasks) => {
    if (selectedSessionId) {
      const cached = sessionCache.get(sessionFileKey(projectDir, selectedSessionId));
      if (cached) return cached;
      const fallback = defaultState(projectDir);
      fallback.session.id = selectedSessionId;
      return fallback;
    }
    const list = tasks ?? taskStates();
    return list.find((s) => !s.muted && s.pendingDecision)
      || list.find((s) => !s.muted && activity(s) === "running")
      || list.find((s) => !s.muted) || list[0] || emptyState;
  };

  const systemSnapshot = (includeIntegrations = false, precomputedState, precomputedTasks) => {
    const tasks = precomputedTasks ?? taskStates();
    const state = precomputedState ?? visibleState(tasks);
    const snapshot = {
      project: { name: path.basename(projectDir), path: projectDir, needsSelection },
      session: state.session,
      selection: { automatic: !pinnedSession, pending: tasks.filter((s) => !s.muted && s.pendingDecision).length },
      usage: usageReport(projectDir),
      observer: observer.status()
    };
    if (includeIntegrations) snapshot.integrations = doctor(projectDir);
    return snapshot;
  };

  const clearActivityTimeout = () => {
    if (activityTimer) {
      clearTimeout(activityTimer);
      activityTimer = null;
    }
  };

  const scheduleActivityTimeout = (state) => {
    clearActivityTimeout();
    if (closed || clients.size === 0) return;
    if (state?.observation?.activity !== "running") return;
    const lastEventMs = Date.parse(state.observation.lastEventAt);
    if (!Number.isFinite(lastEventMs)) return;
    const remaining = lastEventMs + 10 * 60_000 - Date.now() + 50;
    if (remaining <= 0) return;
    activityTimer = setTimeout(() => {
      activityTimer = null;
      broadcastAll();
    }, remaining);
    activityTimer.unref?.();
  };

  const broadcast = (state) => {
    if (clients.size === 0) return;
    const serialized = JSON.stringify(state);
    if (serialized === lastBroadcast) return;
    lastBroadcast = serialized;
    const payload = `data: ${serialized}\n\n`;
    for (const client of clients) client.write(payload);
    scheduleActivityTimeout(state);
  };

  const broadcastSystem = (precomputedState, precomputedTasks) => {
    if (clients.size === 0) return;
    const serialized = JSON.stringify(systemSnapshot(false, precomputedState, precomputedTasks));
    if (serialized === lastSystemBroadcast) return;
    lastSystemBroadcast = serialized;
    const payload = `event: system\ndata: ${serialized}\n\n`;
    for (const client of clients) client.write(payload);
  };

  const broadcastAll = () => {
    if (clients.size === 0) return;
    const tasks = taskStates();
    const state = visibleState(tasks);
    broadcast(state);
    broadcastSystem(state, tasks);
  };

  const closeWatchers = () => {
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    pendingWatchFiles.clear();
    pendingFullReload = false;
    if (sessionWatcher) {
      try { sessionWatcher.close(); } catch {}
      sessionWatcher = null;
    }
    if (parentWatcher) {
      try { parentWatcher.close(); } catch {}
      parentWatcher = null;
    }
  };

  const flushWatchReload = async (dir) => {
    watchDebounceTimer = null;
    if (closed || dir !== projectDir) return;
    const full = pendingFullReload;
    const filesToReload = [...pendingWatchFiles];
    pendingFullReload = false;
    pendingWatchFiles.clear();
    const sDir = sessionsDir(dir);

    if (full) {
      try {
        const entries = await fs.promises.readdir(sDir, { withFileTypes: true });
        const jsonNames = new Set(entries.filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name));
        for (const existing of [...sessionCache.keys()]) {
          if (!jsonNames.has(existing)) sessionCache.delete(existing);
        }
        await Promise.all([...jsonNames].map(async (name) => {
          try {
            const state = await readStateFile(path.join(sDir, name), dir);
            if (!closed && dir === projectDir) sessionCache.set(name, state);
          } catch (error) {
            if (error?.code === "ENOENT" && !closed && dir === projectDir) sessionCache.delete(name);
          }
        }));
      } catch (error) {
        if (error?.code === "ENOENT" && !closed && dir === projectDir) sessionCache.clear();
      }
    } else {
      await Promise.all(filesToReload.map(async (name) => {
        try {
          const state = await readStateFile(path.join(sDir, name), dir);
          if (!closed && dir === projectDir) sessionCache.set(name, state);
        } catch (error) {
          if (error?.code === "ENOENT" && !closed && dir === projectDir) sessionCache.delete(name);
        }
      }));
    }

    if (!closed && dir === projectDir) broadcastAll();
  };

  const scheduleWatchReload = (dir) => {
    if (closed || dir !== projectDir) return;
    if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
    watchDebounceTimer = setTimeout(() => { void flushWatchReload(dir); }, 40);
    watchDebounceTimer.unref?.();
  };

  const setupWatcher = (dir) => {
    closeWatchers();
    if (closed || dir !== projectDir) return;
    const sDir = sessionsDir(dir);
    if (fs.existsSync(sDir)) {
      try {
        sessionWatcher = fs.watch(sDir, (_event, filename) => {
          if (closed || dir !== projectDir) return;
          if (!filename) {
            pendingFullReload = true;
            scheduleWatchReload(dir);
            return;
          }
          const name = String(filename);
          if (name.includes(".tmp-") || !name.endsWith(".json")) return;
          pendingWatchFiles.add(name);
          scheduleWatchReload(dir);
        });
        sessionWatcher.on("error", () => {
          if (sessionWatcher) { try { sessionWatcher.close(); } catch {} sessionWatcher = null; }
        });
      } catch {
        sessionWatcher = null;
      }
      return;
    }

    const hoopDir = path.join(dir, ".hoop");
    const watchTarget = fs.existsSync(hoopDir) ? hoopDir : dir;
    try {
      parentWatcher = fs.watch(watchTarget, () => {
        if (closed || dir !== projectDir) return;
        if (fs.existsSync(sDir)) {
          setupWatcher(dir);
          pendingFullReload = true;
          scheduleWatchReload(dir);
        } else if (watchTarget === dir && fs.existsSync(hoopDir)) {
          setupWatcher(dir);
        }
      });
      parentWatcher.on("error", () => {
        if (parentWatcher) { try { parentWatcher.close(); } catch {} parentWatcher = null; }
      });
    } catch {
      parentWatcher = null;
    }
  };

  loadSessionCache(projectDir);
  setupWatcher(projectDir);

  const onState = (state) => {
    if (state.project.root !== projectDir) return;
    if (state.session?.id) sessionCache.set(sessionFileKey(projectDir, state.session.id), state);
    if (!sessionWatcher && fs.existsSync(sessionsDir(projectDir))) setupWatcher(projectDir);
    if (pinnedSession && state.session.id !== selectedSessionId) {
      broadcastSystem();
      return;
    }
    if (!pinnedSession) selectedSessionId = "";
    broadcastAll();
  };
  events.on("state", onState);

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");

    try {
      const requestHost = new URL(`http://${request.headers.host}`).hostname;
      if (!["127.0.0.1", "localhost", "[::1]"].includes(requestHost)) return sendJson(response, 403, { error: "Hoop 只接受本机访问。" });
      // Local configuration and steering must not be writable by an unrelated website.
      const origin = request.headers.origin;
      if (origin && origin !== `http://${request.headers.host}`) return sendJson(response, 403, { error: "不接受其他网页发起的操作。" });
      if (request.headers["sec-fetch-site"] === "cross-site") return sendJson(response, 403, { error: "不接受跨站请求。" });
      if (request.method === "POST" && request.headers["x-hoop-project"] && decodeURIComponent(request.headers["x-hoop-project"]) !== projectDir) return sendJson(response, 409, { error: "项目已切换，请查看当前项目后重试。" });
      if (request.method === "POST" && request.headers["content-type"] && !request.headers["content-type"].startsWith("application/json")) return sendJson(response, 415, { error: "请使用 JSON 提交。" });
      if (request.method === "GET" && url.pathname === "/api/state") {
        return sendJson(response, 200, visibleState());
      }

      if (request.method === "GET" && url.pathname === "/events") {
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive"
        });
        const tasks = taskStates();
        const state = visibleState(tasks);
        const stateJson = JSON.stringify(state);
        const systemJson = JSON.stringify(systemSnapshot(false, state, tasks));
        response.write(`data: ${stateJson}\n\n`);
        response.write(`event: system\ndata: ${systemJson}\n\n`);
        if (clients.size === 0) {
          lastBroadcast = stateJson;
          lastSystemBroadcast = systemJson;
        }
        clients.add(response);
        scheduleActivityTimeout(state);
        request.on("close", () => {
          clients.delete(response);
          if (clients.size === 0) {
            lastBroadcast = "";
            lastSystemBroadcast = "";
            clearActivityTimeout();
          }
        });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/intent") {
        const body = await bodyJson(request);
        const sessionId = body.session_id || selectedSessionId || "preview";
        selectedSessionId = sessionId;
        return sendJson(response, 200, setIntent(projectDir, body.prompt, { newTask: body.newTask !== false, source: "ui", sessionId }));
      }

      if (request.method === "POST" && url.pathname === "/api/check") {
        const body = await bodyJson(request);
        const sessionId = body.session_id || selectedSessionId || "preview";
        selectedSessionId = sessionId;
        return sendJson(response, 200, await checkDirection(projectDir, body, sessionId));
      }

      if (request.method === "GET" && url.pathname === "/api/system") {
        return sendJson(response, 200, systemSnapshot(url.searchParams.get("integrations") === "1"));
      }

      if (request.method === "GET" && url.pathname === "/api/integrations") {
        return sendJson(response, 200, doctor(projectDir));
      }

      if (request.method === "GET" && url.pathname === "/api/projects") {
        return sendJson(response, 200, await discoverCodexProjects(options.observer?.sessionsRoot));
      }

      if (request.method === "POST" && url.pathname === "/api/retry") {
        const body = await bodyJson(request);
        const result = await observer.recheck(body.session_id || visibleState().session.id);
        broadcastAll();
        return sendJson(response, 200, result);
      }

      if (request.method === "POST" && url.pathname === "/api/project") {
        const body = await bodyJson(request);
        if (typeof body.path !== "string" || !path.isAbsolute(body.path)) throw new Error("请填写项目文件夹的完整路径。");
        const next = fs.realpathSync(body.path);
        if (!fs.statSync(next).isDirectory()) throw new Error("请选择文件夹。");
        if (next === projectDir && !needsSelection) return sendJson(response, 200, { project: { name: path.basename(projectDir), path: projectDir } });
        observer.close();
        closeWatchers();
        clearActivityTimeout();
        clearCompanion(projectDir);
        projectDir = next;
        needsSelection = false;
        emptyState = loadState(projectDir);
        loadSessionCache(projectDir);
        setupWatcher(projectDir);
        observer = createCodexObserver(projectDir, options.observer);
        selectedSessionId = "";
        pinnedSession = false;
        broadcastAll();
        return sendJson(response, 200, { project: { name: path.basename(projectDir), path: projectDir } });
      }

      if (request.method === "POST" && url.pathname === "/api/observer") {
        const body = await bodyJson(request);
        if (body.enabled && needsSelection) throw new Error("请先选择一个工作项目。");
        const status = observer.setEnabled(body.enabled);
        broadcastSystem();
        return sendJson(response, 200, status);
      }

      if (request.method === "GET" && url.pathname === "/api/sessions") {
        return sendJson(response, 200, taskStates().map((s) => ({
          id: s.session.id, title: s.session.title || s.mission.summary, host: s.session.host,
          updatedAt: s.observation.lastEventAt || s.updatedAt, pending: Boolean(s.pendingDecision && !s.muted),
          selected: pinnedSession && s.session.id === selectedSessionId, observing: !s.muted,
          activity: activity(s), independent: s.observation.source === "codex-local"
        })));
      }

      if (request.method === "POST" && url.pathname === "/api/session") {
        const body = await bodyJson(request);
        if (body.session_id && !cachedStates().some((s) => s.session.id === body.session_id)) throw new Error("这项任务已不可用。");
        selectedSessionId = body.session_id || "";
        pinnedSession = Boolean(selectedSessionId);
        broadcastAll();
        return sendJson(response, 200, visibleState());
      }

      if (request.method === "POST" && url.pathname === "/api/integrations") {
        const body = await bodyJson(request);
        if (!["codex", "claude"].includes(body.host)) throw new Error("只支持连接 Codex 或 Claude Code。");
        (body.connected === false ? uninstall : install)(body.host, projectDir);
        return sendJson(response, 200, doctor(projectDir));
      }

      if (request.method === "GET" && url.pathname === "/api/analyzer") {
        return sendJson(response, 200, await analyzerConfig(projectDir));
      }

      if (request.method === "POST" && url.pathname === "/api/analyzer") {
        if (needsSelection) throw new Error("请先选择一个工作项目。");
        return sendJson(response, 200, await configureAnalyzer(projectDir, await bodyJson(request)));
      }

      if (request.method === "POST" && url.pathname === "/api/analyzer/test") {
        if (needsSelection) throw new Error("请先选择一个工作项目。");
        const body = await bodyJson(request);
        return sendJson(response, 200, await verifyAnalyzer(projectDir, Object.keys(body).length ? body : undefined));
      }

      if (request.method === "POST" && url.pathname === "/api/decision") {
        const body = await bodyJson(request);
        const sessionId = body.session_id || visibleState().session.id;
        const payload = decide(projectDir, body.action, body.note, sessionId, { decisionId: body.decision_id, retainRule: body.retain_rule });
        return sendJson(response, payload.result.ok ? 200 : 409, payload.result.ok ? payload : { error: payload.result.message });
      }

      if (request.method === "POST" && url.pathname === "/api/stance") {
        const body = await bodyJson(request);
        return sendJson(response, 200, setStance(projectDir, body.stance, body.session_id || visibleState().session.id));
      }

      if (request.method === "POST" && url.pathname === "/api/mute") {
        const body = await bodyJson(request);
        if (typeof body.muted !== "boolean" || !taskStates().some((s) => s.session.id === (body.session_id || visibleState().session.id))) throw new Error("请选择有效任务并设置观察开关。");
        return sendJson(response, 200, setMuted(projectDir, body.muted, body.session_id || visibleState().session.id));
      }

      if (request.method === "POST" && url.pathname === "/api/reset") {
        const body = await bodyJson(request);
        return sendJson(response, 200, reset(projectDir, body.session_id || selectedSessionId || "preview"));
      }

      if (request.method === "GET" && serveStatic(response, url.pathname)) return;
      sendJson(response, 404, { error: "Not found" });
    } catch (error) {
      sendError(response, 400, error);
    }
  });

  server.on("close", () => {
    closed = true;
    observer.close();
    closeWatchers();
    clearActivityTimeout();
    events.off("state", onState);
    for (const client of clients) client.end();
    clients.clear();
  });

  return { server, projectDir, getProjectDir: () => projectDir };
}

export async function startServer(options = {}) {
  const { server, projectDir, getProjectDir } = createHoopServer(options);
  const port = Number(options.port ?? process.env.HOOP_PORT ?? 4317);
  const host = options.host || "127.0.0.1";
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const url = `http://${host}:${actualPort}`;
  writeCompanion(projectDir, { url, surface: options.surface || "overlay" });
  const heartbeat = setInterval(() => writeCompanion(getProjectDir(), { url, surface: options.surface || "overlay" }), 5_000);
  heartbeat.unref?.();
  server.once("close", () => {
    clearInterval(heartbeat);
    clearCompanion(getProjectDir());
  });
  return { server, projectDir, host, port: actualPort, url };
}
