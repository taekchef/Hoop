// Edge-Docked Slide-Over Drawer state machine, preferences, timeline derivation,
// steering history, native bridge layout payloads, and offline preview fixtures.

export const DRAWER_PREFS_KEY = "hoop.drawer.prefs.v1";
export const STEERING_HISTORY_KEY = "hoop.drawer.steering.v1";

export const DEFAULT_DRAWER_PREFS = Object.freeze({
  edge: "right",
  heightMode: "full",
  pinned: false,
  autoExpandOnDrift: true,
  autoHideDelayMs: 420
});

export function normalizeDrawerPrefs(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const edge = input.edge === "left" ? "left" : "right";
  const heightMode = input.heightMode === "half" ? "half" : "full";
  const pinned = Boolean(input.pinned);
  const autoExpandOnDrift = input.autoExpandOnDrift === undefined ? true : Boolean(input.autoExpandOnDrift);
  const rawDelay = Number(input.autoHideDelayMs);
  const autoHideDelayMs = Number.isFinite(rawDelay) ? Math.max(120, Math.min(2000, Math.round(rawDelay))) : DEFAULT_DRAWER_PREFS.autoHideDelayMs;
  return { edge, heightMode, pinned, autoExpandOnDrift, autoHideDelayMs };
}

export function loadDrawerPrefs(storage) {
  if (!storage) return { ...DEFAULT_DRAWER_PREFS };
  try {
    const raw = storage.getItem(DRAWER_PREFS_KEY);
    return normalizeDrawerPrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_DRAWER_PREFS };
  }
}

export function saveDrawerPrefs(storage, prefs) {
  const normalized = normalizeDrawerPrefs(prefs);
  if (storage) {
    try {
      storage.setItem(DRAWER_PREFS_KEY, JSON.stringify(normalized));
    } catch {}
  }
  return normalized;
}

export function shouldAutoCollapse({
  expanded = false,
  pinned = false,
  activePanel = "",
  composerFocused = false,
  hasDraftText = false,
  busy = false
} = {}) {
  if (!expanded) return false;
  if (pinned) return false;
  if (activePanel) return false;
  if (composerFocused || hasDraftText) return false;
  if (busy) return false;
  return true;
}

export function computeNativeDrawerLayout({
  expanded = false,
  edge = "right",
  heightMode = "full",
  pinned = false,
  attention = false,
  ring = "dormant"
} = {}) {
  const safeEdge = edge === "left" ? "left" : "right";
  const safeHeightMode = heightMode === "half" ? "half" : "full";
  const isExpanded = Boolean(expanded);
  return {
    expanded: isExpanded,
    edge: safeEdge,
    heightMode: safeHeightMode,
    pinned: Boolean(pinned),
    attention: Boolean(attention),
    ring: String(ring || "dormant"),
    width: isExpanded ? 380 : 10,
    collapsedWidth: 10,
    expandedWidth: 380,
    heightRatio: safeHeightMode === "half" ? 0.62 : 1.0,
    interactive: isExpanded
  };
}

export function formatClockTime(isoOrTimestamp, includeSeconds = true) {
  const ms = typeof isoOrTimestamp === "number" ? isoOrTimestamp : Date.parse(isoOrTimestamp || "");
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (!includeSeconds) return `${hh}:${mm}`;
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

const FILE_PATH_RE = /(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8}/g;

export function extractFilePaths(text) {
  if (!text || typeof text !== "string") return [];
  const matches = text.match(FILE_PATH_RE) || [];
  return [...new Set(matches)].slice(0, 6);
}

export function extractTimelineEntries(state, maxItems = 8) {
  if (!state || typeof state !== "object") return [];
  const entries = [];
  const rawTimeline = Array.isArray(state.timeline) ? state.timeline : [];
  for (const item of rawTimeline) {
    if (!item || typeof item !== "object") continue;
    const type = item.type || "event";
    const title = item.title || item.detail || "状态更新";
    const detail = item.detail || "";
    const file = item.metadata?.file || item.metadata?.path || extractFilePaths(`${title} ${detail}`)[0] || "";
    const drift = Boolean(
      item.metadata?.drift ||
      type === "drift" ||
      type === "fork" ||
      item.metadata?.status === "drift" ||
      item.metadata?.status === "fork"
    );
    const aligned = Boolean(
      !drift && (type === "aligned" || item.metadata?.status === "aligned" || type === "decision")
    );
    entries.push({
      id: item.id || `${type}-${entries.length}`,
      title,
      detail,
      file,
      at: item.at || state.updatedAt || "",
      time: formatClockTime(item.at || state.updatedAt, true),
      drift,
      aligned,
      type
    });
  }

  if (!entries.length && Array.isArray(state.observation?.evidence)) {
    for (const ev of state.observation.evidence.slice(-maxItems)) {
      if (!ev || !ev.text) continue;
      const isUser = ev.role === "user";
      const file = extractFilePaths(ev.text)[0] || "";
      entries.push({
        id: ev.id || `ev-${entries.length}`,
        title: isUser ? "用户补充方向" : "助手公开回复",
        detail: ev.text,
        file,
        at: ev.at || state.observation.lastEventAt || state.updatedAt || "",
        time: formatClockTime(ev.at || state.observation.lastEventAt || state.updatedAt, true),
        drift: false,
        aligned: !isUser && state.status === "aligned",
        type: isUser ? "intent" : "evidence"
      });
    }
  }

  return entries.slice(-maxItems);
}

export function buildQuickSteeringChips(state) {
  const pending = state?.pendingDecision;
  const agentText = `${pending?.agentDirection || ""} ${pending?.reasons?.[0] || ""} ${state?.trajectory?.summary || ""}`;
  const files = extractFilePaths(agentText);
  const chips = [];

  if (files.some((f) => /route|router|api/i.test(f))) {
    chips.push({ label: "撤回路由改动", text: "请撤回对现有 API 路由的修改，严格保持在原定文件边界内。" });
  } else if (files.some((f) => /migration|schema|sql|db/i.test(f))) {
    chips.push({ label: "撤回数据库改动", text: "不要新增或修改数据库 Schema 与迁移脚本，请撤回相关改动。" });
  } else {
    chips.push({ label: "撤回越界改动", text: "请撤回超出本次需求边界的改动，只保留约定范围内的修改。" });
  }

  chips.push({ label: "回到原边界", text: "请严格回到最初约定的方向锚点与约束边界，不要扩展范围。" });
  chips.push({ label: "仅修改约定文件", text: "请仅修改原定涉及的核心文件，不要顺手重构其他无关模块。" });
  return chips;
}

export function loadSteeringHistory(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STEERING_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSteeringHistory(storage, historyMap) {
  if (!storage) return;
  try {
    storage.setItem(STEERING_HISTORY_KEY, JSON.stringify(historyMap || {}));
  } catch {}
}

export function addSteeringRecord(historyMap, sessionId, record, maxPerSession = 20) {
  const key = sessionId || "__default__";
  const next = { ...(historyMap || {}) };
  const list = Array.isArray(next[key]) ? [...next[key]] : [];
  const text = String(record?.text || "").trim();
  if (!text) return next;
  const item = {
    id: record.id || `steer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    action: record.action || "steer",
    delivery: record.delivery || "saved",
    at: record.at || new Date().toISOString()
  };
  next[key] = [item, ...list].slice(0, maxPerSession);
  return next;
}

export function parseDrawerPreviewParams(search = "") {
  const params = new URLSearchParams(search || "");
  const preview = params.get("preview");
  if (!preview) return null;
  const mode = ["drift", "aligned", "collapsed", "collapsed-silent", "collapsed-drift", "setup"].includes(preview)
    ? preview
    : "drift";
  const edge = params.get("edge") === "left" ? "left" : params.get("edge") === "right" ? "right" : null;
  const heightMode = params.get("height") === "half" ? "half" : params.get("height") === "full" ? "full" : null;
  const pinnedParam = params.get("pinned");
  const pinned = pinnedParam === "1" || pinnedParam === "true" ? true : pinnedParam === "0" || pinnedParam === "false" ? false : null;
  const panel = params.get("panel") || "";
  const sent = params.get("sent") === "1" || params.get("sent") === "true";
  return { mode, edge, heightMode, pinned, panel, sent };
}

export function createPreviewFixtures(mode = "drift") {
  const baseNow = new Date("2026-12-27T14:22:18+08:00").getTime();
  const iso = (offsetSec) => new Date(baseNow + offsetSec * 1000).toISOString();

  const isCollapsedSilent = mode === "collapsed-silent";
  const isCollapsedDrift = mode === "collapsed" || mode === "collapsed-drift";
  const isDrift = mode === "drift" || isCollapsedDrift;
  const isSetup = mode === "setup";

  const missionRaw = "只重构认证中间件的超时重试逻辑，不要改动现有 API 路由和数据库 Schema";

  const driftTimeline = [
    {
      id: "tl-1",
      type: "action",
      title: "读取认证中间件",
      detail: "分析指数退避与超时边界条件",
      metadata: { file: "src/middleware/auth-middleware.ts" },
      at: iso(-74)
    },
    {
      id: "tl-2",
      type: "action",
      title: "更新超时重试逻辑",
      detail: "在 authMiddleware 中引入 3 次指数退避重试",
      metadata: { file: "src/middleware/auth-middleware.ts", status: "aligned" },
      at: iso(-59)
    },
    {
      id: "tl-3",
      type: "drift",
      title: "修改路由处理器",
      detail: "尝试调整 /api/auth/refresh 路由签名以透传重试上下文",
      metadata: { file: "src/routes/auth.mjs", drift: true, status: "drift" },
      at: iso(-36)
    },
    {
      id: "tl-4",
      type: "drift",
      title: "新建数据库迁移脚本",
      detail: "准备新增 session_retry_count 字段到数据库 Schema",
      metadata: { file: "migrations/004_session.sql", drift: true, status: "drift" },
      at: iso(-13)
    }
  ];

  const alignedTimeline = [
    {
      id: "tl-a1",
      type: "action",
      title: "读取认证中间件",
      detail: "检查现有 Session 校验超时配置",
      metadata: { file: "src/middleware/auth-middleware.ts", status: "aligned" },
      at: iso(-68)
    },
    {
      id: "tl-a2",
      type: "action",
      title: "实现指数退避重试封装",
      detail: "仅修改认证中间件内部超时重试逻辑，未触碰路由与数据库",
      metadata: { file: "src/middleware/auth-middleware.ts", status: "aligned" },
      at: iso(-41)
    },
    {
      id: "tl-a3",
      type: "aligned",
      title: "补充单元测试验证超时回退",
      detail: "新增重试次数与错误透传断言，测试全部通过",
      metadata: { file: "tests/auth-middleware.test.ts", status: "aligned" },
      at: iso(-12)
    }
  ];

  const state = {
    schemaVersion: 1,
    project: { id: "hoop-runtime", name: "hoop-runtime", root: "/workspace/hoop-runtime" },
    session: {
      id: "codex-auth-retry",
      title: "Codex CLI · 认证超时重试",
      host: "codex",
      updatedAt: iso(0)
    },
    status: isSetup ? "dormant" : isDrift ? "drift" : "aligned",
    stance: "balance",
    muted: false,
    mission: isSetup
      ? { raw: "", summary: "", constraints: [], source: "", updatedAt: iso(0) }
      : {
          raw: missionRaw,
          summary: missionRaw,
          constraints: ["仅重构认证中间件超时重试", "不改动现有 API 路由", "不改动数据库 Schema"],
          source: "codex-local",
          updatedAt: iso(-180)
        },
    trajectory: isSetup
      ? { summary: "", rationale: "", impact: "medium", reversibility: "easy", updatedAt: iso(0) }
      : isDrift
      ? {
          summary: "正在修改 src/routes/auth.mjs 并新增 migrations/004_session.sql，超出约定的重构边界",
          rationale: "为了记录重试状态，助手尝试顺带修改 API 路由和数据库表结构",
          impact: "high",
          reversibility: "hard",
          updatedAt: iso(-13)
        }
      : {
          summary: "仅在 src/middleware/auth-middleware.ts 内完成指数退避重试封装，并通过 tests/auth-middleware.test.ts 验证，未触碰任何路由或 Schema。",
          rationale: "所有改动均严格位于约定边界内",
          impact: "low",
          reversibility: "easy",
          updatedAt: iso(-12)
        },
    alignment: isSetup
      ? { score: null, reasons: [] }
      : isDrift
      ? {
          score: 0.28,
          reasons: ["正在修改 src/routes/auth.mjs 并新增 migrations/004_session.sql，超出约定的重构边界"]
        }
      : {
          score: 0.96,
          reasons: ["当前所有改动均限定在认证中间件重试逻辑与对应单测范围内"]
        },
    observation: {
      source: "codex-local",
      cursor: 4,
      evidence: [],
      checkedId: "chk-preview-1",
      checkingUntil: 0,
      lastEventAt: iso(-12),
      sleeping: false,
      activity: isSetup ? "unknown" : "running",
      error: "",
      queued: false,
      lastCheckAt: baseNow - 12_000
    },
    pendingDecision: isDrift
      ? {
          id: "dec-preview-drift-01",
          kind: "drift",
          humanDirection: missionRaw,
          agentDirection: "正在修改 src/routes/auth.mjs 并新增 migrations/004_session.sql，超出约定的重构边界",
          why: "你的原话明确要求不要改动现有 API 路由和数据库 Schema，但 Agent 正在修改路由签名并创建新的数据库迁移文件。",
          reasons: ["超出原定重构边界：触及 API 路由与数据库迁移脚本"],
          impact: "high",
          reversibility: "hard",
          createdAt: iso(-13)
        }
      : null,
    lastDecision: null,
    memory: { rules: [] },
    suppressed: [],
    timeline: isSetup ? [] : isDrift ? driftTimeline : alignedTimeline,
    updatedAt: iso(0)
  };

  const system = {
    project: { name: "hoop-runtime", path: "/workspace/hoop-runtime", needsSelection: isSetup },
    session: state.session,
    selection: { automatic: true, pending: isDrift ? 1 : 0 },
    integrations: { codex: true, claude: false },
    usage: { available: true, requests: 12, completed: 12, failed: 0, inputTokens: 8420, outputTokens: 1310, unreported: 0 },
    observer: { enabled: !isSetup, available: true, sessions: 3, error: "" }
  };

  const config = {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    hasApiKey: !isSetup,
    keyStorage: "keychain"
  };

  const sessions = [
    {
      id: "codex-auth-retry",
      title: "Codex CLI · 认证超时重试",
      host: "codex",
      updatedAt: iso(-12),
      pending: isDrift,
      selected: true,
      observing: true,
      activity: "running",
      independent: true
    },
    {
      id: "claude-web-drawer",
      title: "Claude Code · 侧滑工作台样式",
      host: "claude",
      updatedAt: iso(-420),
      pending: false,
      selected: false,
      observing: true,
      activity: "idle",
      independent: false
    },
    {
      id: "mcp-telemetry",
      title: "MCP · 日志脱敏规则检查",
      host: "generic",
      updatedAt: iso(-1680),
      pending: false,
      selected: false,
      observing: false,
      activity: "idle",
      independent: false
    }
  ];

  const steeringHistory = {
    "codex-auth-retry": [
      {
        id: "steer-prev-1",
        text: "禁止修改 package.json 依赖版本",
        action: "stay",
        delivery: "received",
        at: iso(-378)
      }
    ]
  };

  return {
    state,
    system,
    config,
    sessions,
    steeringHistory,
    defaultExpanded: !(isCollapsedSilent || isCollapsedDrift)
  };
}
