import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import { commandExistsInPath } from "./notifier.mjs";

export function parseSseChunk(buffer, onEvent) {
  const normalized = String(buffer ?? "").replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";

  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      onEvent(dataLines.join("\n"));
    }
  }
  return remainder;
}

export function normalizeServerStateToSession(state, summary = null) {
  const s = state && typeof state === "object" ? state : {};
  const id = s.session?.id || summary?.id || "default";
  const project = s.project?.name || "hoop";
  const title = s.session?.title || summary?.title || s.mission?.summary || "未命名任务";
  const host = s.session?.host || summary?.host || "codex";
  const status = s.pendingDecision?.kind || s.status || (summary?.pending ? "drift" : "aligned");
  const activity = s.observation?.activity || summary?.activity || "unknown";
  const missionRaw = s.mission?.raw || s.mission?.summary || "";
  const constraints = Array.isArray(s.mission?.constraints) ? s.mission.constraints : [];
  const rules = Array.isArray(s.memory?.rules) ? s.memory.rules.map((r) => r.text || String(r)) : [];

  const evidenceLines = [];
  if (Array.isArray(s.pendingDecision?.evidence)) {
    for (const item of s.pendingDecision.evidence) {
      if (typeof item === "string") evidenceLines.push(item);
      else if (item?.quote) evidenceLines.push(`[${item.speaker || "evidence"}] ${item.quote}`);
    }
  }

  return {
    id,
    project,
    title,
    host,
    status,
    activity,
    updatedAt: s.observation?.lastEventAt || s.updatedAt || summary?.updatedAt || new Date().toISOString(),
    mission: {
      raw: missionRaw,
      summary: s.mission?.summary || missionRaw,
      constraints,
      rules
    },
    trajectory: {
      summary: s.trajectory?.summary || s.pendingDecision?.agentDirection || "",
      rationale: s.trajectory?.rationale || s.pendingDecision?.why || "",
      impact: s.trajectory?.impact || s.pendingDecision?.impact || "medium",
      reversibility: s.trajectory?.reversibility || s.pendingDecision?.reversibility || "easy"
    },
    pendingDecision: s.pendingDecision || null,
    lastDecision: s.lastDecision || null,
    files: Array.isArray(s.files) ? s.files : [],
    diff: Array.isArray(s.diff) ? s.diff : evidenceLines,
    timeline: Array.isArray(s.timeline) ? s.timeline : []
  };
}

export function mergeSessionsWithActiveState(sessionSummaries, activeState, existingSessions = []) {
  const existingMap = new Map(existingSessions.map((item) => [item.id, item]));
  const activeId = activeState?.session?.id || "";
  const list = [];

  if (Array.isArray(sessionSummaries) && sessionSummaries.length > 0) {
    for (const summary of sessionSummaries) {
      if (activeState && summary.id === activeId) {
        list.push(normalizeServerStateToSession(activeState, summary));
      } else if (existingMap.has(summary.id)) {
        const prev = existingMap.get(summary.id);
        list.push({
          ...prev,
          title: summary.title || prev.title,
          host: summary.host || prev.host,
          activity: summary.activity || prev.activity,
          updatedAt: summary.updatedAt || prev.updatedAt,
          status: summary.pending ? (prev.status === "fork" ? "fork" : "drift") : prev.status
        });
      } else {
        list.push(normalizeServerStateToSession({
          project: activeState?.project,
          session: { id: summary.id, title: summary.title, host: summary.host },
          status: summary.pending ? "drift" : "aligned",
          mission: { raw: summary.title, summary: summary.title, constraints: [] },
          observation: { activity: summary.activity, lastEventAt: summary.updatedAt }
        }, summary));
      }
    }
  } else if (activeState && (activeState.mission?.raw || activeState.session?.id || activeState.pendingDecision)) {
    list.push(normalizeServerStateToSession(activeState));
  }

  return list;
}

export function copyToClipboard(text, platform = process.platform) {
  const value = String(text ?? "");
  if (!value) return false;
  let cmd = null;
  let args = [];

  if (platform === "darwin") {
    cmd = "pbcopy";
  } else if (platform === "win32") {
    cmd = "clip";
  } else if (platform === "linux") {
    if (commandExistsInPath("wl-copy")) {
      cmd = "wl-copy";
    } else if (commandExistsInPath("xclip")) {
      cmd = "xclip";
      args = ["-selection", "clipboard"];
    } else if (commandExistsInPath("xsel")) {
      cmd = "xsel";
      args = ["--clipboard", "--input"];
    }
  }

  if (!cmd) return false;
  try {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", () => {});
    child.stdin.end(value);
    child.unref?.();
    return true;
  } catch {
    return false;
  }
}

export function requestJson(baseUrl, pathname, options = {}) {
  const method = options.method || "GET";
  const timeoutMs = options.timeoutMs ?? 2500;
  const target = new URL(pathname, baseUrl);
  const transport = target.protocol === "https:" ? https : http;
  const body = options.body !== undefined ? JSON.stringify(options.body) : null;

  return new Promise((resolve, reject) => {
    const headers = { Accept: "application/json" };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(body);
    }

    const req = transport.request(
      target,
      { method, headers, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = { raw: text };
          }
          if ((res.statusCode || 500) >= 400) {
            reject(new Error(parsed?.error || `HTTP ${res.statusCode}`));
          } else {
            resolve(parsed);
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("请求超时"));
    });
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

export async function fetchLiveSnapshot(baseUrl, timeoutMs = 2000) {
  const [sessionsRes, stateRes] = await Promise.all([
    requestJson(baseUrl, "/api/sessions", { timeoutMs }).catch(() => []),
    requestJson(baseUrl, "/api/state", { timeoutMs })
  ]);
  return mergeSessionsWithActiveState(sessionsRes, stateRes, []);
}

export function createLiveClient(options = {}) {
  const baseUrl = options.baseUrl || "http://127.0.0.1:4317";
  const onSessions = options.onSessions || (() => {});
  const onConnection = options.onConnection || (() => {});

  let closed = false;
  let currentReq = null;
  let reconnectTimer = null;
  let pollTimer = null;
  let backoffMs = 1000;
  let cachedSessions = [];
  let latestActiveState = null;

  async function refreshList() {
    if (closed) return;
    try {
      const [summaries, active] = await Promise.all([
        requestJson(baseUrl, "/api/sessions", { timeoutMs: 2000 }).catch(() => []),
        latestActiveState
          ? Promise.resolve(latestActiveState)
          : requestJson(baseUrl, "/api/state", { timeoutMs: 2000 }).catch(() => null)
      ]);
      if (active) latestActiveState = active;
      cachedSessions = mergeSessionsWithActiveState(summaries, latestActiveState, cachedSessions);
      onSessions(cachedSessions);
    } catch {
      // handled by SSE reconnect loop
    }
  }

  function scheduleReconnect() {
    if (closed || reconnectTimer) return;
    onConnection("reconnecting");
    const delay = backoffMs;
    backoffMs = Math.min(10_000, backoffMs * 2);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectSse();
    }, delay);
    reconnectTimer.unref?.();
  }

  function connectSse() {
    if (closed) return;
    onConnection("connecting");
    const target = new URL("/events", baseUrl);
    const transport = target.protocol === "https:" ? https : http;
    let sseBuffer = "";

    const req = transport.request(
      target,
      { method: "GET", headers: { Accept: "text/event-stream" } },
      (res) => {
        if ((res.statusCode || 500) >= 400) {
          res.resume();
          scheduleReconnect();
          return;
        }
        backoffMs = 1000;
        onConnection("connected");
        refreshList();

        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          sseBuffer = parseSseChunk(sseBuffer + chunk, (payload) => {
            try {
              const state = JSON.parse(payload);
              latestActiveState = state;
              cachedSessions = mergeSessionsWithActiveState(
                cachedSessions.map((s) => ({
                  id: s.id,
                  title: s.title,
                  host: s.host,
                  activity: s.activity,
                  updatedAt: s.updatedAt,
                  pending: Boolean(s.pendingDecision)
                })),
                state,
                cachedSessions
              );
              onSessions(cachedSessions);
            } catch {
              // ignore malformed event payload
            }
          });
        });

        res.on("end", () => {
          if (!closed) scheduleReconnect();
        });
        res.on("error", () => {
          if (!closed) scheduleReconnect();
        });
      }
    );

    req.on("error", () => {
      if (!closed) scheduleReconnect();
    });

    currentReq = req;
    req.end();
  }

  function start() {
    connectSse();
    pollTimer = setInterval(refreshList, 4000);
    pollTimer.unref?.();
  }

  function stop() {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (currentReq) currentReq.destroy();
  }

  async function selectSession(session) {
    if (!session?.id) return;
    try {
      const nextState = await requestJson(baseUrl, "/api/session", {
        method: "POST",
        body: { session_id: session.id }
      });
      latestActiveState = nextState;
      await refreshList();
    } catch {
      // fail open
    }
  }

  async function pullBack(session, customNote = "") {
    if (!session) return { ok: false, message: "当前没有可拉回的会话。" };
    const fallbackGuidance =
      customNote ||
      session.pendingDecision?.instructions?.stay ||
      `请按原要求继续：${session.mission?.summary || session.mission?.raw || "保持原方向"}`;

    if (session.pendingDecision) {
      try {
        const res = await requestJson(baseUrl, "/api/decision", {
          method: "POST",
          body: {
            action: "stay",
            session_id: session.id,
            decision_id: session.pendingDecision.id,
            note: customNote || undefined
          }
        });
        const guidance = res?.result?.guidance || fallbackGuidance;
        const copied = copyToClipboard(guidance);
        await refreshList();
        return {
          ok: true,
          message: copied
            ? "已提交「拉回」并复制纠偏文案到剪贴板（粘贴回原 Agent 会话生效）"
            : "已向 Hoop 服务提交「拉回」决定"
        };
      } catch (error) {
        const copied = copyToClipboard(fallbackGuidance);
        return {
          ok: copied,
          message: copied
            ? `服务端提交失败（${error.message}），已复制纠偏文案到剪贴板`
            : `拉回提交失败：${error.message}`
        };
      }
    }

    const copied = copyToClipboard(fallbackGuidance);
    return {
      ok: copied,
      message: copied
        ? "当前无待决偏航，已将原话约束复制到剪贴板"
        : "当前会话暂无待处理的偏航提醒"
    };
  }

  async function sendInlineCorrection(session, instruction) {
    const text = String(instruction || "").trim();
    if (!text) return { ok: false, message: "纠偏指令不能为空。" };
    if (!session) return { ok: false, message: "当前没有选中的会话。" };

    if (session.pendingDecision) {
      return pullBack(session, text);
    }

    try {
      await requestJson(baseUrl, "/api/intent", {
        method: "POST",
        body: {
          prompt: text,
          newTask: false,
          session_id: session.id
        }
      });
      const copied = copyToClipboard(text);
      await refreshList();
      return {
        ok: true,
        message: copied
          ? "已写入补充纠偏约束，并复制到剪贴板"
          : "已向当前会话写入补充纠偏约束"
      };
    } catch (error) {
      const copied = copyToClipboard(text);
      return {
        ok: copied,
        message: copied
          ? `写入服务失败（${error.message}），已复制纠偏指令到剪贴板`
          : `发送失败：${error.message}`
      };
    }
  }

  return {
    start,
    stop,
    refreshList,
    selectSession,
    pullBack,
    sendInlineCorrection
  };
}
