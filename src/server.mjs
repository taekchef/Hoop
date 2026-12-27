import { execFileSync } from "node:child_process";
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
import { listStates, loadState, resolveProjectDir } from "./core/storage.mjs";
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

function runGit(projectDir, args) {
  try {
    return execFileSync("git", args, {
      cwd: projectDir,
      encoding: "utf8",
      timeout: 1500,
      maxBuffer: 256 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return "";
  }
}

function readGitBranch(projectDir) {
  return runGit(projectDir, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
}

function readProjectDiff(projectDir, state) {
  const branch = readGitBranch(projectDir);
  let diff = runGit(projectDir, ["diff", "--no-color", "HEAD"]);
  if (!diff) diff = runGit(projectDir, ["diff", "--no-color"]);
  const maxBytes = 64 * 1024;
  if (diff.length > maxBytes) diff = `${diff.slice(0, maxBytes)}\n... (diff truncated)`;
  let numstat = runGit(projectDir, ["diff", "--numstat", "HEAD"]);
  if (!numstat) numstat = runGit(projectDir, ["diff", "--numstat"]);
  const files = numstat
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...rest] = line.split(/\t+/);
      const filePath = rest.join("\t");
      return {
        path: filePath,
        status: "M",
        additions: Number.isFinite(Number(add)) ? Number(add) : 0,
        deletions: Number.isFinite(Number(del)) ? Number(del) : 0
      };
    })
    .filter((f) => f.path);
  return {
    branch,
    files,
    diff,
    constraint: state?.pendingDecision?.humanDirection || state?.mission?.raw || "",
    reason: state?.pendingDecision?.reasons?.[0] || state?.pendingDecision?.why || "",
    sessionId: state?.session?.id || ""
  };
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
  let emptyState = loadState(projectDir);

  const activity = (s) => s.observation.activity === "running" && Date.now() - Date.parse(s.observation.lastEventAt) > 10 * 60_000 ? "unknown" : s.observation.activity;
  const taskStates = () => listStates(projectDir).filter((s) => s.mission.raw && s.session.id !== "preview");
  const visibleState = () => {
    if (selectedSessionId) return loadState(projectDir, selectedSessionId);
    const states = taskStates();
    return states.find((s) => !s.muted && s.pendingDecision)
      || states.find((s) => !s.muted && activity(s) === "running")
      || states.find((s) => !s.muted) || states[0] || emptyState;
  };

  const broadcast = (state) => {
    const signature = JSON.stringify(state);
    if (signature === lastBroadcast) return;
    lastBroadcast = signature;
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const client of clients) client.write(payload);
  };

  const onState = (state) => {
    if (state.project.root !== projectDir) return;
    if (pinnedSession && state.session.id !== selectedSessionId) return;
    if (!pinnedSession) selectedSessionId = "";
    broadcast(visibleState());
  };
  events.on("state", onState);

  // ponytail: polling is enough for a handful of active coding sessions; switch to a file watcher only if session volume is measured in hundreds.
  const statePoll = setInterval(() => {
    broadcast(visibleState());
  }, 1000);
  statePoll.unref?.();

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
        response.write(`data: ${JSON.stringify(visibleState())}\n\n`);
        clients.add(response);
        request.on("close", () => clients.delete(response));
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
        const state = visibleState();
        return sendJson(response, 200, {
          project: { name: path.basename(projectDir), path: projectDir, branch: readGitBranch(projectDir), needsSelection },
          session: state.session,
          selection: { automatic: !pinnedSession, pending: taskStates().filter((s) => !s.muted && s.pendingDecision).length },
          integrations: doctor(projectDir),
          usage: usageReport(projectDir),
          observer: observer.status()
        });
      }

      if (request.method === "GET" && url.pathname === "/api/diff") {
        return sendJson(response, 200, readProjectDiff(projectDir, visibleState()));
      }

      if (request.method === "GET" && url.pathname === "/api/projects") {
        return sendJson(response, 200, await discoverCodexProjects(options.observer?.sessionsRoot));
      }

      if (request.method === "POST" && url.pathname === "/api/retry") {
        const body = await bodyJson(request);
        return sendJson(response, 200, await observer.recheck(body.session_id || visibleState().session.id));
      }

      if (request.method === "POST" && url.pathname === "/api/project") {
        const body = await bodyJson(request);
        if (typeof body.path !== "string" || !path.isAbsolute(body.path)) throw new Error("请填写项目文件夹的完整路径。");
        const next = fs.realpathSync(body.path);
        if (!fs.statSync(next).isDirectory()) throw new Error("请选择文件夹。");
        if (next === projectDir && !needsSelection) return sendJson(response, 200, { project: { name: path.basename(projectDir), path: projectDir } });
        observer.close();
        clearCompanion(projectDir);
        projectDir = next;
        needsSelection = false;
        emptyState = loadState(projectDir);
        observer = createCodexObserver(projectDir, options.observer);
        selectedSessionId = "";
        pinnedSession = false;
        broadcast(visibleState());
        return sendJson(response, 200, { project: { name: path.basename(projectDir), path: projectDir } });
      }

      if (request.method === "POST" && url.pathname === "/api/observer") {
        const body = await bodyJson(request);
        if (body.enabled && needsSelection) throw new Error("请先选择一个工作项目。");
        return sendJson(response, 200, observer.setEnabled(body.enabled));
      }

      if (request.method === "GET" && url.pathname === "/api/sessions") {
        return sendJson(response, 200, taskStates().map((s) => ({
          id: s.session.id, title: s.session.title || s.mission.summary, host: s.session.host,
          updatedAt: s.observation.lastEventAt || s.updatedAt, pending: Boolean(s.pendingDecision && !s.muted),
          selected: pinnedSession && s.session.id === selectedSessionId, observing: !s.muted,
          activity: activity(s), independent: s.observation.source === "codex-local",
          mission: s.mission.raw, constraints: s.mission.constraints,
          trajectory: s.trajectory, pendingDecision: s.pendingDecision
        })));
      }

      if (request.method === "POST" && url.pathname === "/api/session") {
        const body = await bodyJson(request);
        if (body.session_id && !listStates(projectDir).some((s) => s.session.id === body.session_id)) throw new Error("这项任务已不可用。");
        selectedSessionId = body.session_id || "";
        pinnedSession = Boolean(selectedSessionId);
        broadcast(visibleState());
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
    observer.close();
    events.off("state", onState);
    clearInterval(statePoll);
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
