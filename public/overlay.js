import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

export const STREAM_F_DIMENSIONS = {
  idle: { width: 176, height: 36 },
  thinking: { width: 184, height: 36 },
  setup: { width: 256, height: 38 },
  drift: { width: 424, height: 148 },
  "drift-input": { width: 424, height: 48 },
  resolved: { width: 196, height: 36 },
  panel: { width: 384, height: 420 }
};

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let driftInputMode = false;
let compareOpen = false;
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let previousReceipt;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let demoMode = new URLSearchParams(location.search).get("demo") || "";
const panelHistory = [];
const changingSessions = new Set();

const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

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

function resolveView(status) {
  if (activePanel || expanded) return "panel";
  if (status.ring === "drift" || status.ring === "fork") {
    return driftInputMode ? "drift-input" : "drift";
  }
  if (status.ring === "listening") return "thinking";
  if (status.ring === "resolved" || status.ring === "awaiting") return "resolved";
  if (system?.project?.needsSelection || (!system?.observer?.enabled && !state?.mission?.raw)) {
    return "setup";
  }
  return "idle";
}

function sizeNative(view = $("companion").dataset.view || "idle") {
  const compact = view !== "panel";
  $("companion").dataset.compact = String(compact);
  let width = STREAM_F_DIMENSIONS[view]?.width || 176;
  let height = STREAM_F_DIMENSIONS[view]?.height || 36;

  if (view === "drift") {
    const measured = Math.ceil($("driftCard").scrollHeight + 3);
    height = Math.max(STREAM_F_DIMENSIONS.drift.height, Math.min(540, measured));
  } else if (view === "panel") {
    const content = activePanel ? $(activePanel) : $("mainView");
    height = Math.min(660, Math.max(180, 46 + (content?.scrollHeight || 220)));
  }

  const sizeKey = `${width}:${height}`;
  if (sizeKey !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width });
    lastNativeSize = sizeKey;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => {
    p.hidden = p.id !== name;
  });
  $("mainView").hidden = Boolean(name) || !expanded;
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  sizeNative(activePanel || expanded ? "panel" : $("companion").dataset.view);
  if (name) $(name).querySelector("button")?.focus();
}

function backPanel() {
  panel(panelHistory.pop() || "", false);
  render();
}

function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return minutes + "m 前";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function updateBarsVisibility(view) {
  $("companion").dataset.view = view;
  $("idleBar").hidden = view !== "idle";
  $("thinkingBar").hidden = view !== "thinking";
  $("setupBar").hidden = view !== "setup";
  $("resolvedBar").hidden = view !== "resolved";
  $("driftCard").hidden = view !== "drift";
  $("driftInputForm").hidden = view !== "drift-input";
  $("expandedTopbar").hidden = view !== "panel";
  if (view !== "panel") {
    $("mainView").hidden = true;
    panels.forEach((p) => {
      p.hidden = true;
    });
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
  const taskName = state.session.title || state.mission.summary;

  if (!attention) {
    driftInputMode = false;
    compareOpen = false;
  } else if (pending && pending.id !== lastAttention) {
    lastAttention = pending.id;
    if (!demoMode) {
      driftInputMode = false;
      compareOpen = false;
      activePanel = "";
      expanded = false;
    }
  }

  const receipt = status.receipt;
  if (
    receipt?.delivery === "received" &&
    previousReceipt?.id === receipt.id &&
    previousReceipt.delivery !== "received" &&
    !activePanel
  ) {
    expanded = false;
  }
  previousReceipt = receipt;

  const view = resolveView(status);
  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  updateBarsVisibility(view);

  window.webkit?.messageHandlers?.status?.postMessage({
    title: status.compact,
    attention,
    observing
  });

  // 1. Idle bar copy
  if (status.ring === "paused") {
    text("idleLabel", "已暂停");
    text("idleMeta", "PAUSED");
  } else if (!connected) {
    text("idleLabel", "已断开");
    text("idleMeta", "OFFLINE");
  } else if (status.ring === "unknown") {
    text("idleLabel", "待检查");
    text("idleMeta", "HOLD · 00");
  } else {
    text("idleLabel", "对齐中");
    text("idleMeta", "ALIGNED · 00");
  }

  // 2. Thinking bar copy
  text("thinkingLabel", "核对中");
  text("thinkingMeta", "SYNC");

  // 3. Setup bar copy
  text("setupBarLabel", system.project.needsSelection ? "未关联项目" : "未开启观察");

  // 4. Resolved bar copy
  text("resolvedLabel", status.ring === "awaiting" ? "待粘贴指令" : "已拉回方向");
  text("resolvedMeta", status.ring === "awaiting" ? "COPY" : "OK");

  // 5. Drift card & inline compare drawer
  if (attention && pending) {
    const isFork = pending.kind === "fork";
    const driftCount = Math.max(1, state.timeline?.filter((t) => t.kind === "drift" || t.kind === "fork").length || 2);
    const indexStr = String(driftCount).padStart(2, "0");
    text("driftBadge", `${indexStr} / ${isFork ? "FORK DETECTED" : "DRIFT DETECTED"}`);
    const headline = pending.reasons?.[0] || pending.why || pending.title || "检测到方向偏离";
    text("difference", headline);
    const subtext =
      pending.why && pending.why !== headline
        ? pending.why
        : pending.humanDirection
          ? `原要求：${pending.humanDirection}`
          : "助手当前方案与既定边界存在分歧。";
    text("driftSubtext", subtext);
    text("humanDirection", pending.humanDirection || state.mission.raw);
    text("agentDirection", pending.agentDirection || state.trajectory?.summary);
    $("compareDrawer").hidden = !compareOpen;
    $("compareToggleBtn").setAttribute("aria-expanded", String(compareOpen));
  }

  // 6. Expanded topbar & mainView
  text("statusTitle", hasTask ? taskName : "Hoop");
  text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "SETUP · CODEX" : `${system.project.name} · CODEX`);
  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("setupView").hidden = observing || hasTask;
  $("taskView").hidden = !observing && !hasTask;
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
  text("taskHost", `${system.project.name} · ${hostName(state.session.host)}`);
  text("sessionsButton", system.selection?.pending ? `观察任务 · ${system.selection.pending}` : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = Boolean(receipt);
  $("statusDetail").hidden = Boolean(receipt);
  $("connectModel").hidden = !observing || modeled || attention;
  $("retryCheck").hidden =
    !observing ||
    state.muted ||
    !modeled ||
    !independent ||
    status.ring !== "unknown" ||
    !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;
  text("quickPause", observing ? "暂停观察" : "继续观察");
  if (view === "panel") {
    $("mainView").hidden = Boolean(activePanel) || !expanded;
  }
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));
  $("receipt").hidden = !receipt;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);
  if (receipt) {
    const copy =
      receipt.delivery === "received"
        ? ["原任务已读取纠正内容", "送达的是你确认的完整文字，是否落实仍需查看后续回复。"]
        : receipt.delivery === "manual"
          ? ["纠正内容已保存", "粘贴到原 Codex 任务后才会生效。"]
          : receipt.delivery === "not-required"
            ? ["已忽略这条提醒", "不代表接受助手的新方案。"]
            : ["纠正内容已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。尚未确认送达。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => {
    b.disabled = busy || (!connected && !demoMode);
  });

  sizeNative(view);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error ||
      (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停")
  );
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text(
    "analyzerSummary",
    config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接"
  );
  text(
    "usageSummary",
    system.usage?.available === false ? "用量统计不可用" : `今日检查 ${system.usage?.requests || 0} 次`
  );
  renderUsage();
  render();
}

async function loadSystem() {
  if (changingProject || demoMode) return;
  const next = await api("/api/system");
  if (changingProject) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel();
    expanded = false;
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
  if (demoMode) {
    panel("analyzerPanel");
    render();
    return;
  }
  try {
    config = await api("/api/analyzer");
    modelStartsObserver = start;
    const preset =
      !config.model ||
      (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");
    $("modelProvider").value = preset ? "deepseek" : "custom";
    $("customModel").hidden = preset;
    $("keyHelp").hidden = !preset;
    $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : config.endpoint;
    $("analyzerModel").value = preset ? "deepseek-v4-flash" : config.model;
    $("analyzerKey").value = "";
    $("analyzerKey").placeholder = config.hasApiKey ? "已保存；留空表示不修改" : "填写此接口的密钥";
    text(
      "keyStorage",
      config.keyStorage === "keychain"
        ? "密钥保存在这台 Mac 的钥匙串中。"
        : "本系统通过 HOOP_ANALYZER_API_KEY 环境变量提供密钥。"
    );
    text("analyzerStatus", "");
    text("saveModel", start ? "连接并开始观察" : "连接并保存");
    text(
      "modelScope",
      `${system.project.name} · 使用自己的密钥，按实际用量付费。${
        start ? "开始后会发送本项目的有限任务摘录。" : "只在已开启观察的项目中检查。"
      }`
    );
    panel("analyzerPanel");
    render();
  } catch (e) {
    toast(e.message);
  }
}

async function openProject() {
  $("projectPath").value = system?.project?.path || "";
  text("projectError", "");
  $("nativePicker").hidden = !window.webkit?.messageHandlers?.projectPicker;
  panel("projectPanel");
  render();
  if (demoMode) {
    renderProjectList([
      { name: "hoop-companion", path: "/Users/dev/workspace/hoop-companion" },
      { name: "excerpt-notebook", path: "/Users/dev/workspace/excerpt-notebook" }
    ]);
    return;
  }
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = await api("/api/projects");
    renderProjectList(projects);
  } catch (e) {
    text("recentProjects", e.message);
  }
}

function renderProjectList(projects) {
  $("recentProjects").replaceChildren();
  for (const project of projects) {
    const button = document.createElement("button");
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
  sizeNative("panel");
}

async function toggleObserver(enabled) {
  if (demoMode) {
    system.observer.enabled = enabled;
    renderSystem();
    return;
  }
  try {
    system.observer = await api("/api/observer", { enabled });
    expanded = false;
    panel();
    renderSystem();
  } catch (e) {
    $("observerToggle").checked = system.observer.enabled;
    toast(e.message);
  }
}

function prepareDecision(action, note = "") {
  if (busy || !state?.pendingDecision) return;
  void submitDecision({
    action,
    note,
    session: state.session.id,
    decision: state.pendingDecision.id,
    manual: action !== "ignore" && state.observation.source === "codex-local"
  });
}

async function copyGuidance(value) {
  try {
    if (window.webkit?.messageHandlers?.clipboard) {
      await window.webkit.messageHandlers.clipboard.postMessage(value);
    } else {
      await navigator.clipboard.writeText(value);
    }
    toast("已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
  }
}

async function submitDecision(target) {
  if (busy) return;
  if (demoMode) {
    const now = new Date().toISOString();
    state.pendingDecision = null;
    state.status = target.action === "ignore" ? "aligned" : "resolved";
    state.alignment = { score: 0.94, reasons: [] };
    state.lastDecision =
      target.action === "ignore"
        ? { id: "demo-ignore", action: "ignore", delivery: "not-required", guidance: "", at: now }
        : {
            id: "demo-resolved",
            action: target.action,
            delivery: "received",
            guidance: target.note || "请按原要求保持单文件轻量实现，不要引入重型数据库面板。",
            at: now
          };
    driftInputMode = false;
    compareOpen = false;
    render();
    return;
  }
  busy = true;
  render();
  try {
    const body = {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision
    };
    if (target.note) body.note = target.note;
    const payload = await api("/api/decision", body);
    state = payload.state;
    if (target.manual) await copyGuidance(payload.result.guidance);
    driftInputMode = false;
    compareOpen = false;
    expanded = false;
    panel();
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
  if (demoMode) {
    backPanel();
    toast("模型已连接。");
    return;
  }
  busy = true;
  const controls = [
    ...$("analyzerPanel").querySelectorAll("button, input, select"),
    $("settingsButton"),
    $("statusButton")
  ];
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

function openExpanded() {
  expanded = true;
  panel();
  render();
}

function closeExpanded() {
  expanded = false;
  panel();
  render();
}

// Compact bar triggers
$("idleTrigger").onclick = openExpanded;
$("thinkingTrigger").onclick = openExpanded;
$("resolvedTrigger").onclick = openExpanded;
$("setupStatusTrigger").onclick = openExpanded;
$("setupPickProjectBtn").onclick = () => {
  if (system?.project?.needsSelection) void openProject();
  else openExpanded();
};

// Drift & Drift-Input triggers
$("compareToggleBtn").onclick = () => {
  compareOpen = !compareOpen;
  render();
};

$("openDriftInputBtn").onclick = () => {
  driftInputMode = true;
  compareOpen = false;
  render();
  $("driftInputField").focus();
};

$("driftInputBackBtn").onclick = () => {
  driftInputMode = false;
  render();
};

$("driftInputForm").onsubmit = (event) => {
  event.preventDefault();
  const note = $("driftInputField").value.trim();
  if (!note) {
    $("driftInputField").focus();
    return;
  }
  $("driftInputField").value = "";
  prepareDecision("stay", note);
};

// Expanded topbar & panel controls
$("statusButton").onclick = () => {
  if (activePanel) {
    panel();
    expanded = true;
  } else {
    expanded = !expanded;
  }
  render();
};
$("collapseButton").onclick = closeExpanded;
$("collapseTopBtn").onclick = closeExpanded;
$("settingsButton").onclick = () => {
  if (system) {
    panel("settingsPanel");
    render();
    void loadSystem().catch((e) => toast(e.message));
  }
};
document.querySelectorAll("[data-close]").forEach((b) => {
  b.onclick = backPanel;
});
$("chooseProject").onclick = $("projectEntry").onclick = openProject;

async function chooseProject(path) {
  if (changingProject) return;
  if (demoMode) {
    system.project.needsSelection = false;
    system.project.path = path;
    system.project.name = path.split("/").pop() || "Hoop";
    panel();
    expanded = false;
    renderSystem();
    return;
  }
  if (path === system.project.path && !system.project.needsSelection) {
    backPanel();
    return;
  }
  changingProject = true;
  $("projectPanel")
    .querySelectorAll("button")
    .forEach((b) => {
      b.disabled = true;
    });
  try {
    await api("/api/project", { path });
    [state, system, config] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/analyzer")
    ]);
    lastAttention = "";
    expanded = false;
    panel();
    renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (e) {
    text("projectError", e.message);
  } finally {
    changingProject = false;
    $("projectPanel")
      .querySelectorAll("button")
      .forEach((b) => {
        b.disabled = false;
      });
  }
}

$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};
window.hoopChooseProject = (path) => void chooseProject(path);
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
  sizeNative("panel");
};
$("analyzerForm").onsubmit = (event) => {
  event.preventDefault();
  void saveModel();
};
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => {
  if (demoMode) {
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
  if (demoMode) return;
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

function renderUsage() {
  const usage = system.usage || {};
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text(
    "usageDetails",
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(
      usage.inputTokens || 0
    ).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${
      usage.unreported ? `；${usage.unreported} 次未返回用量` : ""
    }。`
  );
}

document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);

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
  const signature = JSON.stringify([
    items,
    system.observer.enabled,
    [...changingSessions],
    query,
    Math.floor(Date.now() / 60000)
  ]);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  list.replaceChildren();
  if (!items.length) {
    const p = document.createElement("p");
    p.className = "field-note";
    p.textContent = query ? "没有匹配的任务。" : "在这个项目中开始 Codex 任务后，会自动出现在这里。";
    list.append(p);
  }
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "session-item";
    const button = document.createElement("button");
    button.className = "session-open";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const small = document.createElement("small");
    const activity =
      !item.observing || !system.observer.enabled
        ? "已暂停"
        : item.pending
          ? "有一条提醒"
          : item.activity === "running"
            ? "正在工作"
            : item.activity === "idle"
              ? "等待新消息"
              : "最近无更新";
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)]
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
      changingSessions.add(item.id);
      toggle.disabled = true;
      try {
        await api("/api/mute", { muted: !toggle.checked, session_id: item.id });
        state = await api("/api/state");
        render();
      } catch (e) {
        delete list.dataset.signature;
        toast(e.message);
      } finally {
        changingSessions.delete(item.id);
        await loadSessions().catch((e) => toast(e.message));
      }
    };
    row.append(button, toggle);
    list.append(row);
  }
  sizeNative("panel");
}

async function loadSessions() {
  if (demoMode) {
    sessions = [
      {
        id: "demo-1",
        title: "保持轻量单页笔记结构",
        host: "codex",
        updatedAt: new Date().toISOString(),
        pending: Boolean(state.pendingDecision),
        selected: true,
        observing: true,
        activity: "running"
      }
    ];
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
  if (demoMode) {
    panel();
    expanded = true;
    render();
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

$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try {
    await loadSessions();
    panel("sessionsPanel");
    render();
  } catch (e) {
    toast(e.message);
  }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

// Keyboard shortcuts across Stream F states
document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  const view = $("companion").dataset.view;

  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }

  if (event.key === "Escape") {
    if (view === "drift-input") {
      event.preventDefault();
      driftInputMode = false;
      render();
      return;
    }
    if (view === "drift") {
      event.preventDefault();
      if (compareOpen) {
        compareOpen = false;
        render();
      } else {
        prepareDecision("ignore");
      }
      return;
    }
    if (activePanel) backPanel();
    else if (expanded) {
      expanded = false;
      panel();
      render();
    }
    return;
  }

  if (typing) return;

  if (view === "drift") {
    if (event.key === "1") {
      event.preventDefault();
      prepareDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      if (compareOpen) prepareDecision("compare");
      else {
        compareOpen = true;
        render();
      }
    } else if (event.key === "3") {
      event.preventDefault();
      driftInputMode = true;
      compareOpen = false;
      render();
      $("driftInputField").focus();
    }
  } else if (event.key === "," && !activePanel) {
    event.preventDefault();
    $("settingsButton").click();
  }
});

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

function loadDemoState(mode) {
  const now = new Date().toISOString();
  const baseState = {
    project: { root: "/Users/dev/workspace/excerpt-notebook" },
    session: { id: "demo-session", title: "保持轻量单页摘录笔记本", host: "codex" },
    mission: {
      raw: "保持单文件本地摘录笔记本，不要引入后端数据库和重型仪表盘。",
      summary: "保持轻量单文件本地摘录笔记本"
    },
    trajectory: {
      summary: "新增 PostgreSQL 数据库与多栏分析仪表盘模块",
      updatedAt: "2026-12-24T11:58:00Z"
    },
    alignment: { score: 0.96, reasons: [] },
    observation: {
      source: "codex-local",
      activity: "running",
      lastEventAt: now,
      checkingUntil: 0,
      queued: false,
      sleeping: false,
      error: "",
      evidence: [{ role: "assistant", text: "准备引入 PostgreSQL 与后台仪表盘。" }]
    },
    status: "aligned",
    muted: false,
    pendingDecision: null,
    lastDecision: null,
    timeline: [{ kind: "drift" }, { kind: "drift" }],
    updatedAt: now
  };

  const baseSystem = {
    project: { name: "excerpt-notebook", path: "/Users/dev/workspace/excerpt-notebook", needsSelection: false },
    session: baseState.session,
    selection: { automatic: true, pending: 0 },
    usage: { available: true, requests: 14, completed: 14, failed: 0, inputTokens: 18420, outputTokens: 2180 },
    observer: { enabled: true, available: true, sessions: 3, error: "" }
  };

  const baseConfig = {
    mode: "model",
    model: "deepseek-v4-flash",
    endpoint: "https://api.deepseek.com",
    hasApiKey: true,
    keyStorage: "keychain"
  };

  const sampleDecision = {
    id: "dec-demo-02",
    kind: "drift",
    title: "这个方向可能正在偏离",
    humanDirection: "保持单文件本地摘录笔记本，不引入数据库和后台仪表盘。",
    agentDirection: "新增 PostgreSQL 持久化层，并拆分为多栏管理仪表盘视图。",
    why: "助手正把轻量单页工具改写为带数据库与多栏统计的后台系统。",
    reasons: ["助手正引入 PostgreSQL 与多栏后台仪表盘"]
  };

  if (mode === "thinking") {
    baseState.observation.checkingUntil = Date.now() + 60_000;
    baseState.status = "listening";
  } else if (mode === "setup") {
    baseSystem.project.needsSelection = true;
    baseSystem.observer.enabled = false;
    baseState.mission.raw = "";
    baseState.mission.summary = "";
  } else if (mode === "drift" || mode === "drift-input" || mode === "compare") {
    baseState.status = "drift";
    baseState.pendingDecision = sampleDecision;
    baseSystem.selection.pending = 1;
    if (mode === "drift-input") driftInputMode = true;
    if (mode === "compare") compareOpen = true;
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "resp-demo-01",
      action: "stay",
      delivery: "received",
      guidance: "请按原要求保持单文件本地实现，不要引入数据库与后台面板。",
      at: now
    };
  } else if (mode === "settings") {
    activePanel = "settingsPanel";
  } else if (mode === "projects") {
    activePanel = "projectPanel";
  }

  state = baseState;
  system = baseSystem;
  config = baseConfig;
  connected = true;

  if (mode === "projects") {
    renderProjectList([
      { name: "excerpt-notebook", path: "/Users/dev/workspace/excerpt-notebook" },
      { name: "hoop-companion", path: "/Users/dev/workspace/hoop-companion" }
    ]);
  }
  if (activePanel) panel(activePanel, false);
  renderSystem();
}

async function boot() {
  if (demoMode) {
    loadDemoState(demoMode);
    return;
  }
  if (location.protocol === "file:") {
    text("idleLabel", "未连接");
    text("idleMeta", "LOCAL");
    return;
  }
  try {
    [state, system, config] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/analyzer")
    ]);
    connected = true;
    expanded = false;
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
    setInterval(
      () =>
        void loadSystem().catch(() => {
          connected = false;
          render();
        }),
      3000
    );
  } catch {
    text("idleLabel", "未连接");
    text("idleMeta", "RETRY");
    $("idleTrigger").onclick = () => {
      $("idleTrigger").onclick = openExpanded;
      void boot();
    };
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") openExpanded();
};

boot();
