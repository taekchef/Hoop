import { companionStatus } from "./status.js";
import {
  addSteeringRecord,
  buildQuickSteeringChips,
  computeNativeDrawerLayout,
  createPreviewFixtures,
  extractTimelineEntries,
  formatClockTime,
  loadDrawerPrefs,
  loadSteeringHistory,
  parseDrawerPreviewParams,
  saveDrawerPrefs,
  saveSteeringHistory,
  shouldAutoCollapse
} from "./drawer.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

const previewConfig = parseDrawerPreviewParams(location.search);
let previewMode = Boolean(previewConfig);

let prefs = loadDrawerPrefs(window.localStorage);
let steeringHistory = loadSteeringHistory(window.localStorage);

let state;
let system;
let config;
let sessions = [];
let connected = false;
let expanded = false;
let activePanel = "";
let busy = false;
let toastTimer;
let autoHideTimer;
let lastAttention = "";
let lastNativeLayoutKey = "";
let previousReceipt;
let modelStartsObserver = false;
let changingProject = false;
let composerFocused = false;
const panelHistory = [];
const changingSessions = new Set();

const hostName = (host) => ({ codex: "Codex CLI", claude: "Claude Code", generic: "MCP" }[host] || "编程助手");
const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

const FILE_TOKEN_RE = /((?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8})/g;

function renderRichTextWithPaths(element, value) {
  if (!element) return;
  const str = String(value || "");
  element.replaceChildren();
  if (!str) {
    element.textContent = "—";
    return;
  }
  const parts = str.split(FILE_TOKEN_RE);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      const code = document.createElement("span");
      code.className = "inline-path";
      code.textContent = part;
      element.append(code);
    } else {
      element.append(document.createTextNode(part));
    }
  }
}

async function api(url, body) {
  const response = await fetch(
    url,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(system ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {})
          },
          body: JSON.stringify(body)
        }
  );
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "操作未完成，请重试。");
  return payload;
}

function toast(message) {
  text("toast", message);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $("toast").hidden = true;
  }, 3600);
}

function cancelAutoHide() {
  clearTimeout(autoHideTimer);
  autoHideTimer = null;
}

function scheduleAutoHide() {
  cancelAutoHide();
  const canCollapse = shouldAutoCollapse({
    expanded,
    pinned: prefs.pinned,
    activePanel,
    composerFocused,
    hasDraftText: Boolean($("steeringInput")?.value.trim()),
    busy
  });
  if (!canCollapse) return;
  autoHideTimer = setTimeout(() => {
    if (
      shouldAutoCollapse({
        expanded,
        pinned: prefs.pinned,
        activePanel,
        composerFocused,
        hasDraftText: Boolean($("steeringInput")?.value.trim()),
        busy
      })
    ) {
      setExpanded(false);
    }
  }, prefs.autoHideDelayMs);
}

function syncNativeLayout(ring = "dormant", attention = false) {
  const layout = computeNativeDrawerLayout({
    expanded: expanded || Boolean(activePanel),
    edge: prefs.edge,
    heightMode: prefs.heightMode,
    pinned: prefs.pinned,
    attention,
    ring
  });
  const key = JSON.stringify(layout);
  if (key === lastNativeLayoutKey) return;
  lastNativeLayoutKey = key;

  window.webkit?.messageHandlers?.setDrawerLayout?.postMessage(layout);
  window.webkit?.messageHandlers?.drawerState?.postMessage(layout);
  // Keep legacy resize message compatible for older native hosts
  const height = layout.expanded ? (layout.heightMode === "half" ? 560 : 900) : 140;
  window.webkit?.messageHandlers?.resize?.postMessage({ width: layout.width, height });
}

function applyShellAttributes(ring = "dormant", attention = false) {
  const shell = $("drawerShell");
  const isOpen = expanded || Boolean(activePanel);
  shell.dataset.edge = prefs.edge;
  shell.dataset.height = prefs.heightMode;
  shell.dataset.expanded = String(isOpen);
  shell.dataset.pinned = String(prefs.pinned);
  shell.dataset.state = ring;

  $("edgeRail").setAttribute("aria-expanded", String(isOpen));
  $("edgeRail").title = attention ? "检测到方向偏航 · 点击展开 Hoop 工作台" : "展开 Hoop 侧滑工作台";

  $("pinButton").setAttribute("aria-pressed", String(prefs.pinned));
  $("pinButton").title = prefs.pinned ? "已钉住（点击切回自动收起）" : "自动收起（点击钉住工作台）";

  $("dockEdgeButton").title = prefs.edge === "right" ? "当前停靠右侧（点击切换左侧）" : "当前停靠左侧（点击切换右侧）";
  $("heightModeButton").classList.toggle("is-active", prefs.heightMode === "half");
  $("heightModeButton").title = prefs.heightMode === "full" ? "当前全高模式（点击切换半高）" : "当前半高模式（点击切换全高）";

  if ($("autoExpandDriftToggle")) {
    $("autoExpandDriftToggle").checked = prefs.autoExpandOnDrift;
  }

  syncNativeLayout(ring, attention);
}

function setExpanded(next) {
  expanded = Boolean(next);
  if (!expanded) {
    activePanel = "";
    panelHistory.length = 0;
    panels.forEach((p) => {
      p.hidden = true;
    });
  }
  cancelAutoHide();
  render();
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) expanded = true;
  panels.forEach((p) => {
    p.hidden = p.id !== name;
  });
  const showMain = !name;
  $("mainView").hidden = !showMain;
  $("steeringFooter").hidden = !showMain || $("setupView").hidden === false;
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  const status = state && system ? companionStatus(state, system, config, connected) : { ring: "dormant" };
  applyShellAttributes(status.ring, ["fork", "drift"].includes(status.ring));
  if (name) $(name).querySelector("button, input")?.focus();
}

function backPanel() {
  panel(panelHistory.pop() || "", false);
  render();
}

function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return `${minutes} 分钟前`;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function badgeLabel(ring, hasTask, observing) {
  if (!observing && !hasTask) return "待配置";
  switch (ring) {
    case "drift":
      return "偏航";
    case "fork":
      return "分歧";
    case "aligned":
      return "对齐";
    case "listening":
      return "检查中";
    case "paused":
      return "已暂停";
    case "awaiting":
      return "待送达";
    case "resolved":
      return "已纠偏";
    case "unknown":
      return "待确认";
    default:
      return "静默";
  }
}

function autoSizeTextarea(el) {
  if (!el) return;
  el.style.height = "auto";
  const next = Math.max(66, Math.min(132, el.scrollHeight));
  el.style.height = `${next}px`;
}

function renderTimeline() {
  const list = $("timelineList");
  const entries = extractTimelineEntries(state, 8);
  text("timelineCount", `${entries.length} STEPS`);
  list.replaceChildren();

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "timeline-empty";
    empty.textContent = "等待 Agent 产生新的动作或公开回复…";
    list.append(empty);
    return;
  }

  for (const item of entries) {
    const row = document.createElement("div");
    row.className = `timeline-item${item.drift ? " is-drift" : item.aligned ? " is-aligned" : ""}`;
    row.setAttribute("role", "listitem");

    const dot = document.createElement("span");
    dot.className = "timeline-dot";
    dot.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "timeline-body";

    const top = document.createElement("div");
    top.className = "timeline-row";

    const title = document.createElement("span");
    title.className = "timeline-title";
    title.textContent = item.title;

    const time = document.createElement("span");
    time.className = "timeline-time";
    time.textContent = item.time || "";

    top.append(title, time);
    body.append(top);

    if (item.file) {
      const file = document.createElement("div");
      file.className = "timeline-file";
      file.textContent = item.file;
      body.append(file);
    } else if (item.detail && item.detail !== item.title) {
      const sub = document.createElement("div");
      sub.className = "timeline-file";
      sub.textContent = item.detail;
      body.append(sub);
    }

    row.append(dot, body);
    list.append(row);
  }
}

function renderQuickChips() {
  const container = $("quickChips");
  const chips = buildQuickSteeringChips(state).slice(0, 2);
  container.replaceChildren();
  for (const chip of chips) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.textContent = chip.label;
    btn.title = chip.text;
    btn.onclick = () => {
      const input = $("steeringInput");
      const current = input.value.trim();
      input.value = current ? `${current}\n${chip.text}` : chip.text;
      autoSizeTextarea(input);
      input.focus();
      cancelAutoHide();
    };
    container.append(btn);
  }
}

function renderSteeringHistory() {
  const list = $("steeringHistoryList");
  const sessionKey = state?.session?.id || "__default__";
  const items = steeringHistory[sessionKey] || [];
  list.replaceChildren();

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "本会话尚未发出纠偏指令";
    list.append(empty);
    return;
  }

  for (const item of items.slice(0, 4)) {
    const row = document.createElement("div");
    row.className = "history-item";

    const refill = document.createElement("button");
    refill.type = "button";
    refill.className = "history-refill";
    refill.textContent = `· ${item.text}`;
    refill.title = "点击回填到输入框";
    refill.onclick = () => {
      const input = $("steeringInput");
      input.value = item.text;
      autoSizeTextarea(input);
      input.focus();
      cancelAutoHide();
    };

    const meta = document.createElement("span");
    meta.className = "history-meta";

    const resend = document.createElement("button");
    resend.type = "button";
    resend.className = "history-resend";
    resend.textContent = "重发";
    resend.title = "一键重新发送这条纠偏指令";
    resend.onclick = () => void submitSteeringText(item.text);

    const time = document.createElement("span");
    time.className = "mono-meta";
    time.textContent = formatClockTime(item.at, false);

    meta.append(resend, time);
    row.append(refill, meta);
    list.append(row);
  }
}

function render() {
  if (!state || !system) return;
  const observing = system.observer.enabled;
  const hasTask = Boolean(state.mission.raw);
  const independent = state.observation.source === "codex-local";
  const pending = state.pendingDecision;
  const status = companionStatus(state, system, config, connected);
  const attention = ["fork", "drift"].includes(status.ring);
  const modeled = config?.mode === "model" && config?.hasApiKey;

  const sessionDisplay = hasTask
    ? `Hoop · ${hostName(state.session.host)}`
    : "Hoop · Codex CLI";

  $("directionRing").dataset.state = status.ring;
  text("statusTitle", sessionDisplay);

  const badge = $("statusBadge");
  badge.dataset.state = status.ring;
  badge.textContent = badgeLabel(status.ring, hasTask, observing);

  window.webkit?.messageHandlers?.status?.postMessage({
    title: status.compact,
    attention,
    observing
  });

  const showSetup = !observing && !hasTask;
  $("setupView").hidden = !showSetup;
  $("taskView").hidden = showSetup;
  $("steeringFooter").hidden = Boolean(activePanel) || showSetup;
  $("mainView").hidden = Boolean(activePanel);

  text("setupProject", system.project.needsSelection ? "选择项目" : system.project.name);
  text("setupModelSummary", modeled ? config.model : "连接模型");
  text(
    "startObserver",
    !system.observer.available
      ? "请先在 Codex 中开始一个任务"
      : system.project.needsSelection
      ? "选择工作项目"
      : modeled
      ? "开始观察此项目"
      : "连接模型并开始"
  );

  // Meta strip
  const hostLine = `${system.project.name} · ${hostName(state.session.host)}`;
  text("taskHost", hostLine);
  text("sessionsButton", system.selection?.pending ? `会话 · ${system.selection.pending} 提醒` : "切换会话");
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));
  text("contextLabel", status.compact);
  text("quickPause", observing ? "暂停观察" : "继续观察");

  // Utility status notice (only shown when non-routine issue exists)
  const needsModelNotice = observing && !modeled && !attention;
  const needsRetry = observing && !state.muted && modeled && independent && status.ring === "unknown" && state.observation.evidence.some((e) => e.role === "assistant");
  const showNotice = !connected || Boolean(system.observer.error) || state.muted || !observing || needsModelNotice || status.ring === "unknown";
  $("statusNotice").hidden = !showNotice;
  text("taskStatus", status.title);
  text("statusDetail", status.detail);
  $("connectModel").hidden = !needsModelNotice;
  $("retryCheck").hidden = !needsRetry;
  $("resumeTask").hidden = !observing || !state.muted;

  // Direction Anchor (never truncated)
  text("anchorText", state.mission.raw || "在 Codex / Claude 中开始任务后，这里会固定展示你的原始方向锚点。");
  const constraintsWrap = $("anchorConstraints");
  const constraints = Array.isArray(state.mission.constraints) ? state.mission.constraints : [];
  constraintsWrap.replaceChildren();
  constraintsWrap.hidden = !constraints.length;
  for (const item of constraints.slice(0, 4)) {
    const chip = document.createElement("span");
    chip.className = "constraint-chip";
    chip.textContent = item;
    constraintsWrap.append(chip);
  }

  // Unabridged Comparison Block ('原话 vs 实际改动')
  const comparisonTag = $("comparisonTag");
  const comparisonIcon = $("comparisonIcon");
  const agentCard = $("agentCompareCard");
  const agentTag = $("agentCompareTag");

  if (attention && pending) {
    comparisonTag.textContent = status.ring === "drift" ? "DRIFT" : "FORK";
    comparisonTag.className = "mono-tag is-amber";
    comparisonIcon.classList.add("is-amber");
    agentCard.dataset.drift = "true";
    agentTag.textContent = status.ring === "drift" ? "越界" : "分歧";
    agentTag.className = "mono-tag is-amber";

    text("humanDirection", pending.humanDirection || state.mission.raw);
    renderRichTextWithPaths($("agentDirection"), pending.agentDirection || state.trajectory.summary);
    const reason = pending.why || pending.reasons?.[0] || "";
    $("difference").hidden = !reason;
    text("difference", reason);
    $("directionActions").hidden = false;

    if (pending.id !== lastAttention) {
      lastAttention = pending.id;
      if (prefs.autoExpandOnDrift && !(previewConfig && !previewConfig.panel && previewConfig.mode.startsWith("collapsed"))) {
        expanded = true;
      }
    }
  } else {
    comparisonTag.textContent = status.ring === "aligned" ? "ON TRACK" : "MONITOR";
    comparisonTag.className = status.ring === "aligned" ? "mono-tag is-aligned" : "mono-tag";
    comparisonIcon.classList.remove("is-amber");
    agentCard.dataset.drift = "false";
    agentTag.textContent = status.ring === "aligned" ? "对齐中" : "观察中";
    agentTag.className = status.ring === "aligned" ? "mono-tag is-aligned" : "mono-tag";

    text("humanDirection", state.mission.raw || "尚未捕获方向锚点");
    renderRichTextWithPaths(
      $("agentDirection"),
      state.trajectory.summary || (hasTask ? "助手当前动作与你的方向锚点一致，暂无越界改动。" : "等待助手产生第一条公开动作。")
    );
    $("difference").hidden = true;
    $("directionActions").hidden = true;
  }

  // Receipt
  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel && !prefs.pinned) {
    scheduleAutoHide();
  }
  previousReceipt = receipt;
  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);
  if (receipt) {
    const copy =
      receipt.delivery === "received"
        ? ["原任务已读取纠偏指令", "送达的是你确认的完整文字，是否落实仍需查看后续回复。"]
        : receipt.delivery === "manual"
        ? ["纠偏指令已保存并复制", "粘贴到原 Codex 任务后即可生效。"]
        : receipt.delivery === "not-required"
        ? ["已忽略这条提醒", "不代表接受助手的新方案。"]
        : ["纠偏指令已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  // Timeline, quick chips, steering history
  renderTimeline();
  renderQuickChips();
  renderSteeringHistory();

  document.querySelectorAll("[data-decision]").forEach((b) => {
    b.disabled = busy || (!connected && !previewMode);
  });
  $("sendSteeringButton").disabled = busy || (!connected && !previewMode);

  applyShellAttributes(status.ring, attention);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error || (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停")
  );
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text("analyzerSummary", config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接");
  text("usageSummary", system.usage?.available === false ? "用量统计不可用" : `今日检查 ${system.usage?.requests || 0} 次`);
  renderUsage();
  render();
}

function renderUsage() {
  const usage = system.usage || {};
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text(
    "usageDetails",
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`
  );
}

async function loadSystem() {
  if (changingProject || previewMode) return;
  const next = await api("/api/system");
  if (changingProject) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel();
    expanded = !next.observer.enabled;
    lastAttention = "";
  }
  system = next;
  renderSystem();
  if (activePanel === "sessionsPanel") await loadSessions();
}

async function openModel(start = false) {
  if (system.project.needsSelection) {
    await openProject();
    return;
  }
  try {
    if (!previewMode) config = await api("/api/analyzer");
    modelStartsObserver = start;
    const preset = !config.model || (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");
    $("modelProvider").value = preset ? "deepseek" : "custom";
    $("customModel").hidden = preset;
    $("keyHelp").hidden = !preset;
    $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : config.endpoint;
    $("analyzerModel").value = preset ? "deepseek-v4-flash" : config.model;
    $("analyzerKey").value = "";
    $("analyzerKey").placeholder = config.hasApiKey ? "已保存；留空表示不修改" : "填写此接口的密钥";
    text(
      "keyStorage",
      config.keyStorage === "keychain" ? "密钥保存在这台 Mac 的钥匙串中。" : "本系统通过 HOOP_ANALYZER_API_KEY 环境变量提供密钥。"
    );
    text("analyzerStatus", "");
    text("saveModel", start ? "连接并开始观察" : "连接并保存");
    text(
      "modelScope",
      `${system.project.name} · 使用自己的密钥，按实际用量付费。${start ? "开始后会发送本项目的有限任务摘录。" : "只在已开启观察的项目中检查。"}`
    );
    panel("analyzerPanel");
  } catch (e) {
    toast(e.message);
  }
}

async function openProject() {
  $("projectPath").value = system.project.path;
  text("projectError", "");
  $("nativePicker").hidden = !window.webkit?.messageHandlers?.projectPicker;
  panel("projectPanel");
  if (previewMode) {
    $("recentProjects").textContent = "当前处于预览模式。";
    return;
  }
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = await api("/api/projects");
    $("recentProjects").replaceChildren();
    for (const project of projects) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "project-choice";
      const title = document.createElement("strong");
      title.textContent = project.name;
      const detail = document.createElement("small");
      detail.textContent = project.path;
      button.append(title, detail);
      button.onclick = () => void chooseProject(project.path);
      $("recentProjects").append(button);
    }
    if (!projects.length) {
      $("recentProjects").textContent = "还没有找到项目。选择你准备交给 Codex 的文件夹。";
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
  } catch (e) {
    text("recentProjects", e.message);
  }
}

async function toggleObserver(enabled) {
  if (previewMode) {
    system.observer.enabled = enabled;
    renderSystem();
    toast(enabled ? "已恢复观察。" : "已暂停观察。");
    return;
  }
  try {
    system.observer = await api("/api/observer", { enabled });
    expanded = enabled && !state.mission.raw ? true : expanded;
    renderSystem();
    panel();
  } catch (e) {
    $("observerToggle").checked = system.observer.enabled;
    toast(e.message);
  }
}

async function copyGuidance(value) {
  if (!value) return;
  try {
    if (window.webkit?.messageHandlers?.clipboard) {
      await window.webkit.messageHandlers.clipboard.postMessage(value);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    }
    toast("纠偏指令已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板，可从下方记录或回执中手动复制。");
  }
}

function recordSteeringLocal(instruction, action = "stay", delivery = "saved") {
  const sessionId = state?.session?.id || "__default__";
  steeringHistory = addSteeringRecord(steeringHistory, sessionId, {
    text: instruction,
    action,
    delivery,
    at: new Date().toISOString()
  });
  saveSteeringHistory(window.localStorage, steeringHistory);
}

async function submitDecision(target) {
  if (busy) return;
  busy = true;
  render();
  try {
    if (previewMode) {
      const guidance = target.note || state.pendingDecision?.humanDirection || state.mission.raw;
      if (target.action !== "ignore") {
        recordSteeringLocal(guidance, target.action, "manual");
      }
      state.pendingDecision = null;
      state.status = "resolved";
      state.lastDecision = {
        id: target.decision || "preview-dec",
        action: target.action,
        guidance,
        delivery: target.action === "ignore" ? "not-required" : "manual",
        at: new Date().toISOString()
      };
      state.timeline = [
        ...state.timeline,
        {
          id: `tl-steer-${Date.now()}`,
          type: "decision",
          title: target.action === "ignore" ? "忽略本次提醒" : "已发出纠偏指令",
          detail: guidance,
          metadata: { status: "aligned" },
          at: new Date().toISOString()
        }
      ];
      toast(target.action === "ignore" ? "已忽略这条提醒。" : "已发送纠偏指令并记录到历史。");
      render();
      return;
    }

    const payload = await api("/api/decision", {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision,
      ...(target.note ? { note: target.note } : {})
    });
    state = payload.state;
    if (target.action !== "ignore" && payload.result?.guidance) {
      recordSteeringLocal(payload.result.guidance, target.action, state.lastDecision?.delivery || "pending");
    }
    if (target.manual && payload.result?.guidance) {
      await copyGuidance(payload.result.guidance);
    } else if (target.action !== "ignore") {
      toast("纠偏指令已发送。");
    }
    panel();
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    render();
  }
}

function prepareDecision(action) {
  if (busy || !state?.pendingDecision) return;
  const note = $("steeringInput")?.value.trim() || "";
  void submitDecision({
    action,
    session: state.session.id,
    decision: state.pendingDecision.id,
    note: note || undefined,
    manual: action !== "ignore" && state.observation.source === "codex-local"
  });
}

async function submitSteeringText(rawText) {
  const instruction = String(rawText || "").trim();
  if (!instruction || busy) return;

  if (state?.pendingDecision) {
    await submitDecision({
      action: "stay",
      session: state.session.id,
      decision: state.pendingDecision.id,
      note: instruction,
      manual: state.observation.source === "codex-local"
    });
    $("steeringInput").value = "";
    autoSizeTextarea($("steeringInput"));
    return;
  }

  busy = true;
  render();
  try {
    if (previewMode) {
      recordSteeringLocal(instruction, "steer", "manual");
      state.timeline = [
        ...state.timeline,
        {
          id: `tl-steer-${Date.now()}`,
          type: "decision",
          title: "已发送纠偏指令",
          detail: instruction,
          metadata: { status: "aligned" },
          at: new Date().toISOString()
        }
      ];
      $("steeringInput").value = "";
      autoSizeTextarea($("steeringInput"));
      toast("纠偏指令已记录并复制到剪贴板。");
      render();
      return;
    }

    const updated = await api("/api/intent", {
      prompt: instruction,
      newTask: false,
      session_id: state?.session?.id
    });
    state = updated;
    recordSteeringLocal(instruction, "steer", state.observation.source === "codex-local" ? "manual" : "pending");
    $("steeringInput").value = "";
    autoSizeTextarea($("steeringInput"));
    if (state.observation.source === "codex-local") {
      await copyGuidance(instruction);
    } else {
      toast("纠偏指令已更新至当前方向锚点。");
    }
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    render();
  }
}

function modelInput() {
  return {
    mode: "model",
    endpoint: $("analyzerEndpoint").value.trim(),
    model: $("analyzerModel").value.trim(),
    apiKey: $("analyzerKey").value.trim()
  };
}

async function saveModel() {
  if (!$("analyzerForm").reportValidity() || busy) return;
  if (previewMode) {
    backPanel();
    toast("预览模式下已模拟保存模型配置。");
    return;
  }
  busy = true;
  const controls = [...$("analyzerPanel").querySelectorAll("button, input, select"), $("settingsButton")];
  controls.forEach((control) => {
    control.disabled = true;
  });
  text("analyzerStatus", "正在验证连接…");
  try {
    const input = modelInput();
    await api("/api/analyzer/test", input);
    config = await api("/api/analyzer", input);
    $("analyzerKey").value = "";
    if (modelStartsObserver) await toggleObserver(true);
    else backPanel();
    await loadSystem();
    renderSystem();
    toast(modelStartsObserver ? "已开始观察，回到 Codex 照常工作。" : "模型已连接。");
  } catch (e) {
    text("analyzerStatus", e.message);
  } finally {
    busy = false;
    controls.forEach((control) => {
      control.disabled = false;
    });
  }
}

async function chooseProject(projectPath) {
  if (changingProject || previewMode) return;
  if (projectPath === system.project.path && !system.project.needsSelection) {
    backPanel();
    return;
  }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => {
    b.disabled = true;
  });
  try {
    await api("/api/project", { path: projectPath });
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    lastAttention = "";
    expanded = true;
    panel();
    renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (e) {
    text("projectError", e.message);
  } finally {
    changingProject = false;
    $("projectPanel").querySelectorAll("button").forEach((b) => {
      b.disabled = false;
    });
  }
}

function renderSessions() {
  text(
    "sessionsScope",
    system.project.name +
      (system.observer.enabled
        ? " · 新任务自动加入；关闭某项后停止读取和检查。"
        : " · 项目观察已暂停；开启后按下方开关继续。")
  );
  text("followState", system.selection?.automatic ? "已开启" : "开启");
  const query = $("sessionSearch").value.trim().toLocaleLowerCase();
  const items = sessions.filter((s) => s.title.toLocaleLowerCase().includes(query));
  const list = $("sessionList");
  list.replaceChildren();

  if (!items.length) {
    const p = document.createElement("p");
    p.className = "field-note";
    p.textContent = query ? "没有匹配的会话。" : "在这个项目中开始 Codex 任务后，会自动出现在这里。";
    list.append(p);
    return;
  }

  for (const item of items) {
    const row = document.createElement("div");
    row.className = `session-item${item.selected ? " is-selected" : ""}`;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "session-open";

    const title = document.createElement("strong");
    title.textContent = item.title;

    const small = document.createElement("small");
    const activity =
      !item.observing || !system.observer.enabled
        ? "已暂停"
        : item.pending
        ? "检测到偏航"
        : item.activity === "running"
        ? "正在工作"
        : item.activity === "idle"
        ? "等待新消息"
        : "最近无更新";
    small.textContent = [hostName(item.host), item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)]
      .filter(Boolean)
      .join(" · ");

    button.append(title, small);
    button.setAttribute("aria-pressed", String(item.selected));
    button.onclick = () => void selectSession(item.id);

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", `观察“${item.title}”`);
    toggle.checked = item.observing;
    toggle.disabled = changingSessions.has(item.id);
    toggle.onchange = async () => {
      if (previewMode) {
        item.observing = toggle.checked;
        renderSessions();
        return;
      }
      changingSessions.add(item.id);
      toggle.disabled = true;
      try {
        await api("/api/mute", { muted: !toggle.checked, session_id: item.id });
        state = await api("/api/state");
        render();
      } catch (e) {
        toast(e.message);
      } finally {
        changingSessions.delete(item.id);
        await loadSessions().catch((e) => toast(e.message));
      }
    };

    row.append(button, toggle);
    list.append(row);
  }
}

async function loadSessions() {
  if (previewMode) {
    renderSessions();
    return;
  }
  const project = system.project.path;
  const result = await api("/api/sessions");
  if (project !== system.project.path) return;
  sessions = result;
  renderSessions();
}

async function selectSession(id) {
  if (previewMode) {
    sessions = sessions.map((s) => ({ ...s, selected: id ? s.id === id : s.id === sessions[0]?.id }));
    const chosen = sessions.find((s) => s.selected) || sessions[0];
    if (chosen) {
      state.session.id = chosen.id;
      state.session.title = chosen.title;
      state.session.host = chosen.host;
    }
    system.selection.automatic = !id;
    panel();
    render();
    toast(id ? `已切换至：${chosen?.title}` : "已开启自动跟随活跃会话。");
    return;
  }
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system");
    expanded = true;
    panel();
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ------------------------------------------------------------------
// Edge-Docked Drawer Interactions & Event Listeners
// ------------------------------------------------------------------
$("edgeRail").addEventListener("mouseenter", () => {
  cancelAutoHide();
  if (!expanded) setExpanded(true);
});

$("edgeRail").addEventListener("click", () => {
  cancelAutoHide();
  setExpanded(!expanded);
});

$("drawer").addEventListener("mouseenter", () => {
  cancelAutoHide();
});

$("drawer").addEventListener("mouseleave", () => {
  scheduleAutoHide();
});

$("collapseButton").onclick = () => {
  setExpanded(false);
};

$("dockEdgeButton").onclick = () => {
  prefs = saveDrawerPrefs(window.localStorage, {
    ...prefs,
    edge: prefs.edge === "right" ? "left" : "right"
  });
  render();
  toast(prefs.edge === "left" ? "已切换至屏幕左侧停靠" : "已切换至屏幕右侧停靠");
};

$("heightModeButton").onclick = () => {
  prefs = saveDrawerPrefs(window.localStorage, {
    ...prefs,
    heightMode: prefs.heightMode === "full" ? "half" : "full"
  });
  render();
  toast(prefs.heightMode === "half" ? "已切换为半高工作台（62vh）" : "已切换为全高工作台（100vh）");
};

$("pinButton").onclick = () => {
  prefs = saveDrawerPrefs(window.localStorage, {
    ...prefs,
    pinned: !prefs.pinned
  });
  cancelAutoHide();
  render();
  toast(prefs.pinned ? "已钉住工作台，保持常驻展开" : "已切回自动收起模式");
};

$("autoExpandDriftToggle").onchange = (event) => {
  prefs = saveDrawerPrefs(window.localStorage, {
    ...prefs,
    autoExpandOnDrift: event.target.checked
  });
  toast(prefs.autoExpandOnDrift ? "偏航时将自动滑出工作台" : "偏航时仅在 6px 边条显示琥珀提示线");
};

$("settingsButton").onclick = () => {
  if (!system) return;
  if (activePanel === "settingsPanel") {
    panel();
    render();
    return;
  }
  panel("settingsPanel");
  void loadSystem().catch((e) => toast(e.message));
};

$("sessionSelector").onclick = $("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  if (!system) return;
  $("sessionSearch").value = "";
  try {
    await loadSessions();
    panel("sessionsPanel");
  } catch (e) {
    toast(e.message);
  }
};

document.querySelectorAll("[data-close]").forEach((b) => {
  b.onclick = backPanel;
});

// Inline Direction Anchor editor
$("editAnchorButton").onclick = () => {
  const form = $("anchorEditForm");
  const isHidden = form.hidden;
  form.hidden = !isHidden;
  if (isHidden) {
    $("anchorEditInput").value = state?.mission?.raw || "";
    $("anchorEditInput").focus();
    cancelAutoHide();
  }
};

$("cancelAnchorEdit").onclick = () => {
  $("anchorEditForm").hidden = true;
};

$("anchorEditForm").onsubmit = async (event) => {
  event.preventDefault();
  const nextAnchor = $("anchorEditInput").value.trim();
  if (!nextAnchor) return;
  if (previewMode) {
    state.mission.raw = nextAnchor;
    state.mission.summary = nextAnchor;
    if (state.pendingDecision) state.pendingDecision.humanDirection = nextAnchor;
    $("anchorEditForm").hidden = true;
    render();
    toast("方向锚点已更新。");
    return;
  }
  try {
    state = await api("/api/intent", { prompt: nextAnchor, newTask: false, session_id: state?.session?.id });
    $("anchorEditForm").hidden = true;
    render();
    toast("方向锚点已更新。");
  } catch (e) {
    toast(e.message);
  }
};

// Steering Composer
const steeringInput = $("steeringInput");
steeringInput.addEventListener("focus", () => {
  composerFocused = true;
  cancelAutoHide();
});
steeringInput.addEventListener("blur", () => {
  composerFocused = false;
});
steeringInput.addEventListener("input", () => {
  autoSizeTextarea(steeringInput);
  cancelAutoHide();
});
steeringInput.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void submitSteeringText(steeringInput.value);
  }
});

$("sendSteeringButton").onclick = () => {
  void submitSteeringText(steeringInput.value);
};

// Existing settings / project / analyzer / decision listeners
$("chooseProject").onclick = $("projectEntry").onclick = openProject;
$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};
window.hoopChooseProject = (p) => void chooseProject(p);
$("nativePicker").onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit.messageHandlers.quit.postMessage({});
$("startObserver").onclick = () =>
  system.project.needsSelection
    ? void openProject()
    : config?.mode === "model" && config.hasApiKey
    ? void toggleObserver(true)
    : void openModel(true);
$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("analyzerEntry").onclick = $("connectModel").onclick = () => void openModel();
$("setupModel").onclick = () => void openModel();
$("modelProvider").onchange = () => {
  const preset = $("modelProvider").value === "deepseek";
  $("customModel").hidden = preset;
  $("keyHelp").hidden = !preset;
  $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : "";
  $("analyzerModel").value = preset ? "deepseek-v4-flash" : "";
  $("analyzerKey").value = "";
  text("analyzerStatus", "");
};
$("analyzerForm").onsubmit = (event) => {
  event.preventDefault();
  void saveModel();
};
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => {
  if (previewMode) {
    state.muted = false;
    render();
    return;
  }
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已继续观察此任务。");
  } catch (e) {
    toast(e.message);
  }
};
$("retryCheck").onclick = async () => {
  if (previewMode) return;
  $("retryCheck").disabled = true;
  try {
    const result = await api("/api/retry", { session_id: state.session.id });
    state = result.state;
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    $("retryCheck").disabled = false;
  }
};
document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
$("copyAgain").onclick = () => void copyGuidance(state?.lastDecision?.guidance);
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (!$("anchorEditForm").hidden) {
      $("anchorEditForm").hidden = true;
      return;
    }
    if (activePanel) {
      backPanel();
    } else if (expanded) {
      setExpanded(false);
    }
  }
});

// Native macOS bridge callbacks
window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") {
    expanded = true;
    panel("settingsPanel");
    return;
  }
  if (action === "pause") {
    void toggleObserver(!system.observer.enabled);
    return;
  }
  if (action === "show" || action === "edgeEnter") {
    cancelAutoHide();
    setExpanded(true);
    return;
  }
  if (action === "collapse") {
    setExpanded(false);
    return;
  }
  if (action === "edgeLeave") {
    scheduleAutoHide();
    return;
  }
  if (action === "toggle") {
    setExpanded(!expanded);
  }
};

async function boot() {
  if (previewConfig) {
    const fixtures = createPreviewFixtures(previewConfig.mode);
    state = fixtures.state;
    system = fixtures.system;
    config = fixtures.config;
    sessions = fixtures.sessions;
    connected = true;

    if (previewConfig.edge) prefs.edge = previewConfig.edge;
    if (previewConfig.heightMode) prefs.heightMode = previewConfig.heightMode;
    if (previewConfig.pinned !== null) prefs.pinned = previewConfig.pinned;

    const existing = steeringHistory[state.session.id] || [];
    if (!existing.length) {
      steeringHistory = { ...steeringHistory, ...fixtures.steeringHistory };
    }

    expanded = fixtures.defaultExpanded;
    if (previewConfig.sent) {
      recordSteeringLocal("请立即撤回 src/routes/auth.mjs 与 migrations/004_session.sql 的越界改动，仅保留认证中间件重试重构。", "stay", "manual");
      state.pendingDecision = null;
      state.status = "resolved";
      state.lastDecision = {
        id: "dec-preview-sent",
        action: "stay",
        guidance: "请立即撤回 src/routes/auth.mjs 与 migrations/004_session.sql 的越界改动，仅保留认证中间件重试重构。",
        delivery: "manual",
        at: new Date().toISOString()
      };
    }

    renderSystem();
    if (previewConfig.panel === "settings") {
      panel("settingsPanel");
    } else if (previewConfig.panel === "sessions") {
      renderSessions();
      panel("sessionsPanel");
    }
    return;
  }

  if (location.protocol === "file:") {
    text("statusTitle", "请通过启动命令打开 Hoop");
    text("contextLabel", "在项目文件夹运行 npm start");
    return;
  }

  try {
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
    expanded = prefs.pinned || (!system.observer.enabled && !state.mission.raw) || Boolean(state.pendingDecision && prefs.autoExpandOnDrift);
    renderSystem();

    const source = new EventSource("/events");
    source.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data);
        if (changingProject || next.project.root !== system.project.path) return;
        state = next;
        connected = true;
        render();
      } catch {}
    };
    source.onerror = () => {
      connected = false;
      render();
    };
    setInterval(() => void loadSystem().catch(() => {
      connected = false;
      render();
    }), 3000);
  } catch {
    text("statusTitle", "Hoop 服务未连接");
    text("contextLabel", "点击边条重试连接");
    expanded = true;
    applyShellAttributes("unknown", false);
  }
}

boot();
