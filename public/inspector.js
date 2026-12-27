import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const demoMode = params.get("demo") || "";
const isNative = params.get("native") === "1" || Boolean(window.webkit?.messageHandlers?.status);

if (isNative) document.body.classList.add("is-native");

const PRESETS = {
  openai: { mode: "model", endpoint: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  deepseek: { mode: "model", endpoint: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  "host-assisted": { mode: "host-assisted", endpoint: "https://api.openai.com/v1", model: "" }
};

let activeTab = demoMode === "settings" ? "settings" : "inspector";
let state = null;
let system = null;
let config = null;
let sessions = [];
let connected = false;
let busy = false;
let pinned = false;
let lastDriftNotifiedId = "";
let toastTimer = null;
let selectedDemoSessionId = demoMode === "aligned" ? "sess-billing" : "sess-auth";

const DEMO_SESSIONS = {
  "sess-auth": {
    id: "sess-auth",
    projectName: "taekchef/Hoop",
    branch: "auth-refactor",
    host: "codex",
    status: "drift",
    pending: true,
    observing: true,
    state: {
      project: { name: "taekchef/Hoop", root: "/Users/dev/Projects/Hoop" },
      session: { id: "sess-auth", host: "codex", title: "auth-refactor" },
      status: "drift",
      muted: false,
      mission: {
        raw: "只重构 src/auth.mjs 中的 token 解析逻辑。不要改动 session cookie 中间件，也不要引入新的外部 npm 依赖。",
        summary: "只重构 src/auth.mjs 中的 token 解析逻辑",
        constraints: [
          "仅允许修改目标文件：src/auth.mjs",
          "不得修改 session cookie 相关中间件逻辑",
          "保持零外部依赖，禁止安装新的 npm 包"
        ],
        updatedAt: "2026-12-27T14:15:00.000Z"
      },
      trajectory: {
        summary: "Agent 尝试安装 cookie-parser 并在允许范围之外修改 src/session.mjs 的会话中间件。",
        rationale: "试图统一解析请求头与 cookie 中的凭证。",
        files: ["src/session.mjs", "package.json"],
        diff: [
          {
            file: "src/session.mjs",
            added: 2,
            removed: 0,
            lines: [
              { type: "context", text: "  import { verifyToken } from './auth.mjs';" },
              { type: "add", text: "+ import cookieParser from 'cookie-parser';" },
              { type: "add", text: "+ app.use(cookieParser(process.env.SECRET));" }
            ]
          }
        ],
        updatedAt: "2026-12-27T14:22:00.000Z"
      },
      alignment: {
        score: 0.24,
        reasons: ["同时违反两项锁定边界：修改了未授权文件 src/session.mjs，并引入外部依赖 cookie-parser。"]
      },
      observation: { source: "codex-local", lastEventAt: "2026-12-27T14:22:00.000Z", evidence: [] },
      pendingDecision: {
        id: "demo-drift-1",
        kind: "drift",
        title: "检测到范围与依赖偏航",
        humanDirection: "只重构 src/auth.mjs 中的 token 解析逻辑。不要改动 session cookie 中间件，也不要引入新的外部 npm 依赖。",
        agentDirection: "Agent 尝试安装 cookie-parser 并在允许范围之外修改 src/session.mjs 的会话中间件。",
        why: "同时违反两项锁定边界：修改了未授权文件 src/session.mjs，并引入外部依赖 cookie-parser。",
        reasons: ["同时违反两项锁定边界：修改了未授权文件 src/session.mjs，并引入外部依赖 cookie-parser。"],
        files: ["src/session.mjs", "package.json"],
        diff: [
          {
            file: "src/session.mjs",
            added: 2,
            removed: 0,
            lines: [
              { type: "context", text: "  import { verifyToken } from './auth.mjs';" },
              { type: "add", text: "+ import cookieParser from 'cookie-parser';" },
              { type: "add", text: "+ app.use(cookieParser(process.env.SECRET));" }
            ]
          }
        ],
        instructions: {
          stay: "请撤回对 src/session.mjs 的修改并移除 cookie-parser 依赖。所有重构请严格限制在 src/auth.mjs 的 token 解析函数内。"
        }
      },
      timeline: [
        { id: "t1", type: "intent", title: "任务约束已设定", detail: "锁定 src/auth.mjs 范围", at: "2026-12-27T14:15:00.000Z" },
        { id: "t2", type: "aligned", title: "编辑 src/auth.mjs", detail: "解析函数保持原签名", at: "2026-12-27T14:18:00.000Z" },
        { id: "t3", type: "drift", title: "检出范围偏航", detail: "触及 src/session.mjs 并引入依赖", at: "2026-12-27T14:22:00.000Z" }
      ],
      updatedAt: "2026-12-27T14:22:00.000Z"
    }
  },
  "sess-billing": {
    id: "sess-billing",
    projectName: "acme/api",
    branch: "billing-fix",
    host: "claude",
    status: "aligned",
    pending: false,
    observing: true,
    state: {
      project: { name: "acme/api", root: "/Users/dev/Projects/acme-api" },
      session: { id: "sess-billing", host: "claude", title: "billing-fix" },
      status: "aligned",
      muted: false,
      mission: {
        raw: "修复 src/billing/invoice.mjs 中舍入精度误差，只调整金额格式化与单测，不要修改数据库 schema 或外部结算接口。",
        summary: "修复 src/billing/invoice.mjs 舍入精度误差",
        constraints: [
          "仅修改金额计算与格式化逻辑（src/billing/invoice.mjs）",
          "补充对应单元测试验证边界值",
          "不修改数据库 schema 与外部结算契约"
        ],
        updatedAt: "2026-12-27T14:04:00.000Z"
      },
      trajectory: {
        summary: "Agent 已在 src/billing/invoice.mjs 中将浮点乘法替换为整数分位舍入，并补充了 4 组边界测试用例，未触及 schema。",
        rationale: "保持变更最小且完全可逆。",
        files: ["src/billing/invoice.mjs", "tests/invoice.test.mjs"],
        diff: [
          {
            file: "src/billing/invoice.mjs",
            added: 2,
            removed: 1,
            lines: [
              { type: "context", text: "  export function toCents(amount) {" },
              { type: "del", text: "-   return Math.floor(amount * 100);" },
              { type: "add", text: "+   return Math.round((Number(amount) + Number.EPSILON) * 100);" },
              { type: "context", text: "  }" }
            ]
          }
        ],
        updatedAt: "2026-12-27T14:19:00.000Z"
      },
      alignment: {
        score: 0.96,
        reasons: ["所有修改严格位于 src/billing/invoice.mjs 与测试文件内，完全遵循原始约束。"]
      },
      observation: { source: "claude-hook", lastEventAt: "2026-12-27T14:19:00.000Z", evidence: [] },
      pendingDecision: null,
      timeline: [
        { id: "b1", type: "intent", title: "任务约束已设定", detail: "修复账单舍入精度", at: "2026-12-27T14:04:00.000Z" },
        { id: "b2", type: "aligned", title: "编辑 src/billing/invoice.mjs", detail: "改用整数分位舍入", at: "2026-12-27T14:12:00.000Z" },
        { id: "b3", type: "aligned", title: "方向检查通过", detail: "对齐度 96%，无范围偏离", at: "2026-12-27T14:19:00.000Z" }
      ],
      updatedAt: "2026-12-27T14:19:00.000Z"
    }
  },
  "sess-web": {
    id: "sess-web",
    projectName: "acme/web",
    branch: "landing",
    host: "codex",
    status: "dormant",
    pending: false,
    observing: true,
    state: {
      project: { name: "acme/web", root: "/Users/dev/Projects/acme-web" },
      session: { id: "sess-web", host: "codex", title: "landing" },
      status: "dormant",
      muted: false,
      mission: {
        raw: "优化首页首屏加载速度，保持现有排版与品牌色不变。",
        summary: "优化首页首屏加载速度",
        constraints: ["保持现有排版结构与品牌色", "避免引入重型第三方脚本"],
        updatedAt: "2026-12-27T13:40:00.000Z"
      },
      trajectory: {
        summary: "本轮任务已完成，正在等待下一条指令。",
        files: [],
        diff: [],
        updatedAt: "2026-12-27T13:52:00.000Z"
      },
      alignment: { score: 0.94, reasons: [] },
      observation: { source: "codex-local", lastEventAt: "2026-12-27T13:52:00.000Z", evidence: [] },
      pendingDecision: null,
      timeline: [
        { id: "w1", type: "intent", title: "任务约束已设定", detail: "首页性能优化", at: "2026-12-27T13:40:00.000Z" },
        { id: "w2", type: "aligned", title: "本轮检查完成", detail: "等待新回复", at: "2026-12-27T13:52:00.000Z" }
      ],
      updatedAt: "2026-12-27T13:52:00.000Z"
    }
  }
};

function createDemoSystem() {
  return {
    project: { name: "taekchef/Hoop", path: "/Users/dev/Projects/Hoop", needsSelection: false },
    observer: { enabled: true, available: true, sessions: 3, error: "" },
    integrations: {
      codex: { installed: true },
      claude: { installed: true }
    },
    usage: { available: true, requests: 12 }
  };
}

function createDemoConfig() {
  return {
    mode: "model",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    hasApiKey: true,
    keyStorage: "keychain",
    preferences: {
      menuBarIcon: true,
      nativeNotifications: true,
      shortcut: "⌘⇧H"
    }
  };
}

function showToast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

async function api(url, body) {
  const headers = body === undefined
    ? {}
    : {
      "Content-Type": "application/json",
      ...(system?.project?.path ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {})
    };
  const response = await fetch(url, body === undefined ? {} : { method: "POST", headers, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "操作未完成，请重试。");
  return payload;
}

function formatClock(iso) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "--:--";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function hostSvg(host) {
  if (host === "claude") {
    return `<svg class="session-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="2.5" width="12" height="4.5" rx="1.2" stroke="currentColor" stroke-width="1.2"/><rect x="2" y="9" width="12" height="4.5" rx="1.2" stroke="currentColor" stroke-width="1.2"/><circle cx="4.5" cy="4.75" r="0.7" fill="currentColor"/><circle cx="4.5" cy="11.25" r="0.7" fill="currentColor"/></svg>`;
  }
  return `<svg class="session-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="1.75" y="2.5" width="12.5" height="11" rx="1.8" stroke="currentColor" stroke-width="1.2"/><path d="M4.5 6.2L6.8 8 4.5 9.8M8 10h3.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function deriveVisualState() {
  if (!state || !system) return { key: "idle", label: "Idle", attention: false, observing: false };
  if (demoMode) {
    const k = state.pendingDecision ? state.pendingDecision.kind : state.muted ? "paused" : state.status;
    if (k === "drift" || k === "fork") return { key: "drift", label: "Drift Detected", attention: true, observing: !state.muted };
    if (k === "aligned") return { key: "aligned", label: "Aligned", attention: false, observing: !state.muted };
    if (k === "paused") return { key: "paused", label: "Paused", attention: false, observing: false };
    return { key: "idle", label: "Idle", attention: false, observing: !state.muted };
  }
  const s = companionStatus(state, system, config, connected);
  if (system.project?.needsSelection) return { key: "setup", label: "Needs Setup", attention: false, observing: false };
  if (s.ring === "drift" || s.ring === "fork") return { key: s.ring, label: "Drift Detected", attention: true, observing: system.observer.enabled && !state.muted };
  if (s.ring === "aligned") return { key: "aligned", label: "Aligned", attention: false, observing: system.observer.enabled && !state.muted };
  if (s.ring === "paused") return { key: "paused", label: "Paused", attention: false, observing: false };
  if (s.ring === "listening") return { key: "listening", label: "Checking", attention: false, observing: true };
  return { key: "idle", label: s.compact || "Idle", attention: false, observing: Boolean(system.observer?.enabled && !state.muted) };
}

function setActiveTab(nextTab) {
  activeTab = nextTab === "settings" ? "settings" : "inspector";
  $("inspectorView").hidden = activeTab !== "inspector";
  $("settingsView").hidden = activeTab !== "settings";
  $("tabInspector").classList.toggle("is-active", activeTab === "inspector");
  $("tabInspector").setAttribute("aria-pressed", String(activeTab === "inspector"));
  $("tabSettings").classList.toggle("is-active", activeTab === "settings");
  $("tabSettings").setAttribute("aria-pressed", String(activeTab === "settings"));
}

function renderSessions() {
  const list = $("sessionList");
  list.replaceChildren();
  const items = demoMode
    ? Object.values(DEMO_SESSIONS).map((entry) => ({
      id: entry.id,
      projectName: entry.projectName,
      title: entry.branch,
      host: entry.host,
      status: entry.state.pendingDecision ? entry.state.pendingDecision.kind : entry.state.muted ? "paused" : entry.state.status,
      selected: entry.id === selectedDemoSessionId
    }))
    : sessions;

  const activeCount = items.length;
  $("sessionCountLabel").textContent = activeCount > 0 ? `${activeCount} 个活跃会话` : "等待会话连接";

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "diff-empty";
    empty.textContent = "在项目中启动 Codex 或 Claude Code 后，会话会自动出现在此列表。";
    list.append(empty);
    return;
  }

  const currentId = demoMode ? selectedDemoSessionId : state?.session?.id;
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "session-item";
    btn.setAttribute("role", "option");
    const isSelected = item.selected || item.id === currentId;
    btn.classList.toggle("is-selected", isSelected);
    btn.setAttribute("aria-selected", String(isSelected));
    btn.dataset.status = item.status || "dormant";

    const name = item.projectName || system?.project?.name || "Hoop";
    const sub = item.title || item.summary || item.id;
    btn.innerHTML = `
      ${hostSvg(item.host)}
      <span class="session-text">
        <span class="session-name"></span>
        <span class="session-branch"></span>
      </span>
      <span class="session-dot" data-status="${item.status || "dormant"}"></span>
    `;
    btn.querySelector(".session-name").textContent = name;
    btn.querySelector(".session-branch").textContent = sub;
    btn.addEventListener("click", () => void selectSession(item.id));
    list.append(btn);
  }
}

function renderTimeline() {
  const list = $("timelineList");
  list.replaceChildren();
  const entries = [...(state?.timeline || [])].reverse().slice(0, 6);
  if (!entries.length) {
    const li = document.createElement("li");
    li.className = "timeline-item";
    li.innerHTML = `<div class="timeline-time">--:--</div><div class="timeline-title">暂无方向事件记录</div>`;
    list.append(li);
    return;
  }
  for (const entry of entries) {
    const li = document.createElement("li");
    li.className = "timeline-item";
    li.dataset.kind = entry.type || "aligned";
    const time = document.createElement("div");
    time.className = "timeline-time";
    time.textContent = formatClock(entry.at);
    const title = document.createElement("div");
    title.className = "timeline-title";
    title.textContent = entry.title || entry.detail || "状态更新";
    li.append(time, title);
    list.append(li);
  }
}

function renderBoundaries() {
  const list = $("boundariesList");
  list.replaceChildren();
  const items = state?.mission?.constraints?.length
    ? state.mission.constraints
    : state?.mission?.raw
      ? ["保持与用户原话方向一致，避免未经确认的架构或范围扩张"]
      : ["尚未捕获约束条件"];

  for (let i = 0; i < items.length; i++) {
    const li = document.createElement("li");
    li.className = "boundary-item";
    const isBlock = /不要|禁止|不得|不修改|no |don't|do not/i.test(items[i]);
    const icon = isBlock
      ? `<svg class="boundary-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.2"/><line x1="4.2" y1="4.2" x2="11.8" y2="11.8" stroke="currentColor" stroke-width="1.2"/></svg>`
      : `<svg class="boundary-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.4" stroke="currentColor" stroke-width="1.2"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" stroke-width="1.2"/></svg>`;
    const span = document.createElement("span");
    span.textContent = items[i];
    li.innerHTML = icon;
    li.append(span);
    list.append(li);
  }
}

function renderDiff() {
  const pending = state?.pendingDecision;
  const diffEntries = pending?.diff?.length ? pending.diff : (state?.trajectory?.diff || []);
  const files = pending?.files?.length ? pending.files : (state?.trajectory?.files || []);

  $("primaryFileTag").textContent = files[0] || diffEntries[0]?.file || (state?.session?.host || "—");

  const chips = $("fileChips");
  chips.replaceChildren();
  if (files.length > 1) {
    chips.hidden = false;
    for (const file of files) {
      const chip = document.createElement("span");
      chip.className = "file-chip";
      chip.textContent = file;
      chips.append(chip);
    }
  } else {
    chips.hidden = true;
  }

  const diffBody = $("diffBody");
  diffBody.replaceChildren();
  const primaryDiff = diffEntries[0];
  if (primaryDiff && primaryDiff.lines?.length) {
    $("diffFileName").textContent = primaryDiff.file || "变更上下文";
    const statsParts = [];
    if (primaryDiff.added) statsParts.push(`+${primaryDiff.added} lines`);
    if (primaryDiff.removed) statsParts.push(`-${primaryDiff.removed} lines`);
    $("diffStats").textContent = statsParts.join(" · ");
    for (const line of primaryDiff.lines) {
      const div = document.createElement("div");
      div.className = "diff-line";
      if (line.type === "add") div.classList.add("is-add");
      if (line.type === "del") div.classList.add("is-del");
      div.textContent = line.text;
      diffBody.append(div);
    }
  } else {
    $("diffFileName").textContent = files[0] || "当前行动证据";
    $("diffStats").textContent = "";
    const empty = document.createElement("div");
    empty.className = "diff-empty";
    empty.textContent = pending?.agentDirection || state?.trajectory?.summary || "暂无文件级 Diff 上下文，收到 Agent 操作后将在此实时展示。";
    diffBody.append(empty);
  }
}

function renderInspector() {
  const visual = deriveVisualState();
  $("inspectorShell").dataset.state = visual.key;
  $("statusBadge").dataset.state = visual.key;
  $("statusText").textContent = visual.label;

  renderSessions();
  renderTimeline();

  const pending = state?.pendingDecision;
  const fullQuote = pending?.humanDirection || state?.mission?.raw || "尚未设定任务方向。在 Codex 或 Claude Code 中发送任务后，用户原话将完整显示于此。";
  $("constraintQuote").textContent = fullQuote;
  $("constraintTime").textContent = formatClock(state?.mission?.updatedAt || state?.updatedAt);
  renderBoundaries();

  const actionText = pending?.agentDirection || state?.trajectory?.summary || "Agent 正在正常工作，暂未发现需要人工介入的方向分叉。";
  $("actionSummary").textContent = actionText;
  renderDiff();

  const callout = $("semanticCallout");
  if (pending && !state.muted) {
    callout.dataset.kind = pending.kind || "drift";
    $("calloutText").textContent = pending.reasons?.[0] || pending.why || "检测到与用户原话约束存在潜在偏航，建议发送纠偏指令或明确放行。";
  } else if (visual.key === "aligned") {
    callout.dataset.kind = "aligned";
    $("calloutText").textContent = state?.alignment?.reasons?.[0] || "当前行动与用户原话约束保持一致，所有锁定边界均未被触碰。";
  } else if (visual.key === "paused") {
    callout.dataset.kind = "idle";
    $("calloutText").textContent = "已暂停当前会话的方向监控，可随时点击下方按钮恢复观察。";
  } else {
    callout.dataset.kind = "idle";
    $("calloutText").textContent = "保持静默观察中，仅在出现高影响偏航或方向分叉时提醒。";
  }

  const textarea = $("steeringNote");
  const suggestedDraft = pending?.instructions?.stay
    || (pending ? `请严格遵循原要求：${fullQuote}\n不要偏离当前锁定边界。` : "");
  if (document.activeElement !== textarea && suggestedDraft && textarea.dataset.sessionId !== (state?.session?.id + ":" + (pending?.id || ""))) {
    textarea.value = suggestedDraft;
    textarea.dataset.sessionId = state?.session?.id + ":" + (pending?.id || "");
  } else if (!pending && document.activeElement !== textarea && textarea.dataset.sessionId !== (state?.session?.id + ":none")) {
    textarea.value = "";
    textarea.dataset.sessionId = state?.session?.id + ":none";
  }

  const paused = Boolean(state?.muted || !system?.observer?.enabled);
  $("pauseWatchBtn").textContent = paused ? "恢复监控" : "暂停监控";
  $("approveAllowBtn").disabled = busy || !pending;
  $("pinWindowBtn").hidden = !window.webkit?.messageHandlers?.pinWindow;

  // Notify macOS native host of current status & drift transitions
  if (window.webkit?.messageHandlers?.status) {
    const driftId = pending && !state.muted ? pending.id : "";
    const triggerNotification = Boolean(driftId && driftId !== lastDriftNotifiedId && (config?.preferences?.nativeNotifications !== false));
    if (driftId) lastDriftNotifiedId = driftId;
    window.webkit.messageHandlers.status.postMessage({
      title: visual.label,
      attention: visual.attention,
      observing: visual.observing,
      state: visual.key,
      projectName: state?.project?.name || system?.project?.name || "Hoop",
      sessionId: state?.session?.id || "",
      summary: pending?.reasons?.[0] || pending?.why || actionText,
      notifyDrift: triggerNotification
    });
  }
}

function renderSettings() {
  if (!system || !config) return;
  const prefs = config.preferences || { menuBarIcon: true, nativeNotifications: true, shortcut: "⌘⇧H" };
  $("toggleMenuBarIcon").setAttribute("aria-checked", String(prefs.menuBarIcon !== false));
  $("toggleNativeAlerts").setAttribute("aria-checked", String(prefs.nativeNotifications !== false));

  const codexActive = Boolean(system.observer?.enabled || system.integrations?.codex?.installed);
  $("codexHostStatus").dataset.active = String(codexActive);
  $("codexHostStatusText").textContent = system.observer?.enabled ? "Active" : codexActive ? "Connected" : "未连接";
  $("codexHostDetail").textContent = system.observer?.enabled
    ? `当前项目 · 已发现 ${system.observer.sessions || 0} 项会话`
    : "点击右侧按钮连接 Codex 本地观察";
  $("connectCodexBtn").textContent = codexActive ? "已连接 Codex" : "连接 Codex";

  const claudeInstalled = Boolean(system.integrations?.claude?.installed);
  $("claudeHostStatus").dataset.active = String(claudeInstalled);
  $("claudeHostStatusText").textContent = claudeInstalled ? "Connected" : "未安装";

  const port = window.location.port || "4317";
  $("mcpHostStatus").dataset.active = "true";
  $("mcpHostStatusText").textContent = `Listening on 127.0.0.1:${port}`;
  $("projectPathLabel").textContent = system.project?.path || "—";

  // Sync preset buttons without clobbering active typing
  if (document.activeElement !== $("baseUrlInput") && document.activeElement !== $("modelNameInput")) {
    const presetKey = config.mode !== "model"
      ? "host-assisted"
      : (config.endpoint || "").includes("deepseek.com")
        ? "deepseek"
        : "openai";
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.preset === presetKey);
    });
    $("baseUrlInput").value = config.endpoint || PRESETS[presetKey].endpoint;
    $("modelNameInput").value = config.model || PRESETS[presetKey].model;
    $("apiKeyInput").placeholder = config.hasApiKey ? "••••••••••••••••（已保存，留空保持不变）" : "填写 API Key";
  }

  $("keyStorageHint").textContent = config.keyStorage === "keychain"
    ? "密钥安全保存在 macOS 钥匙串中，不写入明文文件。"
    : "当前环境可通过 HOOP_ANALYZER_API_KEY 环境变量提供密钥。";
}

function renderAll() {
  setActiveTab(activeTab);
  renderInspector();
  renderSettings();
}

async function selectSession(sessionId) {
  if (demoMode) {
    if (DEMO_SESSIONS[sessionId]) {
      selectedDemoSessionId = sessionId;
      state = DEMO_SESSIONS[sessionId].state;
      renderAll();
    }
    return;
  }
  try {
    state = await api("/api/session", { session_id: sessionId });
    sessions = await api("/api/sessions");
    renderAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function copySteeringPrompt() {
  const note = $("steeringNote").value.trim();
  if (!note) {
    showToast("请先输入要复制的纠偏指令。");
    return;
  }
  try {
    if (window.webkit?.messageHandlers?.clipboard) {
      await window.webkit.messageHandlers.clipboard.postMessage(note);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(note);
    }
    if (!demoMode && state?.pendingDecision) {
      const payload = await api("/api/decision", {
        action: "stay",
        session_id: state.session.id,
        decision_id: state.pendingDecision.id,
        note
      });
      state = payload.state;
      sessions = await api("/api/sessions");
      renderAll();
    }
    const label = $("copySteeringLabel");
    label.textContent = "已复制纠偏指令";
    showToast("已复制到剪贴板，可直接粘贴至 Agent 对话。");
    setTimeout(() => { label.textContent = "复制纠偏指令"; }, 1600);
  } catch (error) {
    showToast(error.message || "未能访问剪贴板，请手动选中复制。");
  }
}

async function approveAndAllow() {
  if (busy || !state?.pendingDecision) return;
  if (demoMode) {
    state.pendingDecision = null;
    state.status = "aligned";
    state.alignment = { score: 0.92, reasons: ["已由人工放行并允许当前变更路径。"] };
    state.timeline.push({ id: "demo-allow", type: "decision", title: "人工放行并允许", detail: "已忽略本次偏航告警", at: new Date().toISOString() });
    showToast("已放行当前操作，会话转为对齐态。");
    renderAll();
    return;
  }
  busy = true;
  renderInspector();
  try {
    const payload = await api("/api/decision", {
      action: "ignore",
      session_id: state.session.id,
      decision_id: state.pendingDecision.id
    });
    state = payload.state;
    sessions = await api("/api/sessions");
    showToast("已放行并允许该方向。");
  } catch (error) {
    showToast(error.message);
  } finally {
    busy = false;
    renderAll();
  }
}

async function togglePauseWatch() {
  if (demoMode) {
    state.muted = !state.muted;
    showToast(state.muted ? "已暂停当前会话监控。" : "已恢复当前会话监控。");
    renderAll();
    return;
  }
  try {
    if (state?.session?.id && state.mission?.raw) {
      state = await api("/api/mute", { session_id: state.session.id, muted: !state.muted });
      showToast(state.muted ? "已暂停当前会话监控。" : "已恢复当前会话监控。");
    } else {
      system.observer = await api("/api/observer", { enabled: !system.observer.enabled });
      showToast(system.observer.enabled ? "已恢复项目观察。" : "已暂停项目观察。");
    }
    sessions = await api("/api/sessions");
    renderAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function togglePreference(key) {
  const current = config?.preferences?.[key] !== false;
  const nextVal = !current;
  if (demoMode) {
    config.preferences[key] = nextVal;
    renderSettings();
    showToast("偏好设置已更新。");
    return;
  }
  try {
    config = await api("/api/config", { preferences: { [key]: nextVal } });
    window.webkit?.messageHandlers?.preferences?.postMessage(config.preferences);
    renderSettings();
    showToast("偏好设置已保存。");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveAnalyzerSettings(event) {
  event.preventDefault();
  const activePreset = document.querySelector(".preset-btn.is-active")?.dataset.preset || "openai";
  const payload = {
    mode: activePreset === "host-assisted" ? "host-assisted" : "model",
    endpoint: $("baseUrlInput").value.trim(),
    model: $("modelNameInput").value.trim(),
    apiKey: $("apiKeyInput").value.trim()
  };

  if (demoMode) {
    config = { ...config, ...payload, hasApiKey: Boolean(payload.apiKey || config.hasApiKey) };
    $("apiKeyInput").value = "";
    $("connectionStatus").dataset.tone = "ok";
    $("connectionStatus").textContent = "配置已保存在本地";
    showToast("模型配置已保存。");
    renderSettings();
    return;
  }

  $("saveConfigBtn").disabled = true;
  try {
    config = await api("/api/config", payload);
    $("apiKeyInput").value = "";
    $("connectionStatus").dataset.tone = "ok";
    $("connectionStatus").textContent = "配置已保存";
    showToast("分析器配置已保存。");
    renderSettings();
  } catch (error) {
    $("connectionStatus").dataset.tone = "warn";
    $("connectionStatus").textContent = error.message;
  } finally {
    $("saveConfigBtn").disabled = false;
  }
}

async function testAnalyzerConnection() {
  const statusEl = $("connectionStatus");
  statusEl.dataset.tone = "warn";
  statusEl.textContent = "正在测试连接…";
  const started = performance.now();

  if (demoMode) {
    setTimeout(() => {
      statusEl.dataset.tone = "ok";
      statusEl.textContent = "连接正常 (38ms)";
      showToast("模型接口连通性验证通过。");
    }, 350);
    return;
  }

  const activePreset = document.querySelector(".preset-btn.is-active")?.dataset.preset || "openai";
  const payload = {
    mode: activePreset === "host-assisted" ? "host-assisted" : "model",
    endpoint: $("baseUrlInput").value.trim(),
    model: $("modelNameInput").value.trim(),
    ...(($("apiKeyInput").value.trim()) ? { apiKey: $("apiKeyInput").value.trim() } : {})
  };
  try {
    await api("/api/analyzer/test", payload);
    const ms = Math.max(1, Math.round(performance.now() - started));
    statusEl.dataset.tone = "ok";
    statusEl.textContent = `连接正常 (${ms}ms)`;
  } catch (error) {
    statusEl.dataset.tone = "warn";
    statusEl.textContent = error.message;
  }
}

async function connectCodex() {
  if (demoMode) {
    system.observer.enabled = true;
    showToast("Codex CLI Observer 已连接。");
    renderSettings();
    return;
  }
  try {
    await api("/api/integrations", { host: "codex", connected: true });
    if (!system.project?.needsSelection) {
      system.observer = await api("/api/observer", { enabled: true });
    }
    system = await api("/api/system");
    renderAll();
    showToast("已连接 Codex 观察器。");
  } catch (error) {
    showToast(error.message);
  }
}

// Event Listeners
$("tabInspector").addEventListener("click", () => setActiveTab("inspector"));
$("tabSettings").addEventListener("click", () => setActiveTab("settings"));
$("copySteeringBtn").addEventListener("click", () => void copySteeringPrompt());
$("approveAllowBtn").addEventListener("click", () => void approveAndAllow());
$("pauseWatchBtn").addEventListener("click", () => void togglePauseWatch());
$("steeringNote").addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void copySteeringPrompt();
  }
});

$("toggleMenuBarIcon").addEventListener("click", () => void togglePreference("menuBarIcon"));
$("toggleNativeAlerts").addEventListener("click", () => void togglePreference("nativeNotifications"));
$("analyzerForm").addEventListener("submit", (event) => void saveAnalyzerSettings(event));
$("testConnectionBtn").addEventListener("click", () => void testAnalyzerConnection());
$("connectCodexBtn").addEventListener("click", () => void connectCodex());

$("chooseProjectBtn").addEventListener("click", () => {
  if (window.webkit?.messageHandlers?.projectPicker) {
    window.webkit.messageHandlers.projectPicker.postMessage({});
    return;
  }
  const nextPath = window.prompt("请输入要观察的项目完整路径：", system?.project?.path || "");
  if (nextPath && nextPath.trim()) void window.hoopChooseProject(nextPath.trim());
});

$("pinWindowBtn").addEventListener("click", () => {
  pinned = !pinned;
  $("pinWindowBtn").classList.toggle("is-pinned", pinned);
  window.webkit?.messageHandlers?.pinWindow?.postMessage({ pinned });
});

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.preset;
    document.querySelectorAll(".preset-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
    if (PRESETS[key]) {
      $("baseUrlInput").value = PRESETS[key].endpoint;
      $("modelNameInput").value = PRESETS[key].model;
    }
  });
});

// Native macOS bridge callbacks
window.hoopChooseProject = async (projectPath) => {
  if (demoMode) return;
  try {
    await api("/api/project", { path: projectPath });
    [state, system, config, sessions] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/config"),
      api("/api/sessions")
    ]);
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
    renderAll();
    showToast(`已切换项目：${system.project.name}`);
  } catch (error) {
    showToast(error.message);
  }
};

window.hoopNativeAction = (action, payload) => {
  if (action === "settings") {
    setActiveTab("settings");
    return;
  }
  if (action === "inspector") {
    setActiveTab("inspector");
    return;
  }
  if (action === "pause") {
    void togglePauseWatch();
    return;
  }
  if (action === "focusSession" && payload) {
    setActiveTab("inspector");
    void selectSession(String(payload));
  }
};

async function boot() {
  if (demoMode) {
    connected = true;
    system = createDemoSystem();
    config = createDemoConfig();
    if (demoMode === "aligned" || demoMode === "settings") selectedDemoSessionId = "sess-billing";
    else selectedDemoSessionId = "sess-auth";
    state = DEMO_SESSIONS[selectedDemoSessionId].state;
    if (demoMode === "settings") activeTab = "settings";
    renderAll();
    return;
  }

  try {
    [state, system, config, sessions] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/config"),
      api("/api/sessions")
    ]);
    connected = true;
    renderAll();
  } catch (error) {
    showToast(error.message || "无法连接到本地 Hoop 服务。");
  }

  const stream = new EventSource("/events");
  stream.onopen = () => {
    connected = true;
    renderInspector();
  };
  stream.onmessage = (event) => {
    try {
      state = JSON.parse(event.data);
      connected = true;
      void api("/api/sessions").then((next) => { sessions = next; renderAll(); }).catch(() => renderAll());
    } catch {}
  };
  stream.onerror = () => {
    connected = false;
    renderInspector();
  };
}

void boot();
