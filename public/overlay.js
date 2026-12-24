import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let driftInputOpen = false;
let demoMode = new URLSearchParams(location.search).get("demo") || "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let previousReceipt;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
const panelHistory = [];
const changingSessions = new Set();

const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => { const el = $(id); if (el) el.textContent = value || ""; };

const STANCE_CAPTIONS = {
  follow: "跟随：尽量保持静默，仅在明显违背核心约束时提醒。",
  balance: "平衡：仅在关键架构或需求分歧时从刘海展开提醒。",
  question: "追问：对范围扩大或隐含假设更敏感，提前确认方向。"
};

function createDemoSnapshot(mode) {
  const now = new Date().toISOString();
  const baseSystem = {
    project: { name: "Hoop", path: "/Users/alex/Projects/Hoop", needsSelection: mode === "setup" },
    selection: { automatic: true, pending: mode === "drift" || mode === "drift-input" ? 1 : 0 },
    usage: { available: true, requests: 12, completed: 12, failed: 0, inputTokens: 18420, outputTokens: 2160, unreported: 0 },
    observer: { enabled: mode !== "setup", available: true, sessions: 3, error: "" }
  };
  const baseConfig = { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", hasApiKey: true, keyStorage: "keychain" };
  const baseState = {
    project: { id: "hoop", name: "Hoop", root: "/Users/alex/Projects/Hoop" },
    session: { id: "demo-session", host: "codex", title: "Apple 原生刘海翼重构", updatedAt: now },
    status: "aligned",
    stance: "balance",
    muted: false,
    mission: { raw: mode === "setup" ? "" : "保留现有导航结构与零依赖约束，仅做视觉重构。", summary: "保留现有导航结构与零依赖约束", constraints: [], source: "codex-local", updatedAt: now },
    trajectory: { summary: "按原生 macOS 顶边刘海翼方案实现", rationale: "", impact: "medium", reversibility: "easy", updatedAt: now },
    alignment: { score: 0.96, reasons: [] },
    observation: { source: "codex-local", cursor: 0, evidence: [], checkedId: "", checkingUntil: 0, lastEventAt: now, sleeping: false, activity: "running", error: "", queued: false, lastCheckAt: Date.now() },
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };

  if (mode === "setup") {
    baseState.status = "dormant";
    baseState.alignment.score = null;
  } else if (mode === "drift" || mode === "drift-input") {
    baseState.status = "drift";
    baseState.alignment.score = 0.42;
    baseState.pendingDecision = {
      id: "demo-decision-1",
      kind: "drift",
      humanDirection: "保持零外部前端框架依赖，直接在 public/ 原生 HTML/CSS/JS 中迭代，保留现有单栏精简结构。",
      agentDirection: "引入 React + Tailwind 构建链路，并新增左侧边栏与独立统计仪表盘页面。",
      why: "Agent 准备引入 React 构建链路并新增侧边栏仪表盘，偏离了你要求的「零依赖」与「轻量顶边翼」方向。",
      reasons: ["Agent 准备引入 React 构建链路并新增侧边栏仪表盘，偏离了你要求的「零依赖」与「轻量顶边翼」方向。"]
    };
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.alignment.score = null;
    baseState.lastDecision = {
      id: "demo-resp-1",
      action: "stay",
      at: new Date(Date.now() + 1000).toISOString(),
      delivery: "received",
      guidance: "请按原要求继续：保持零外部前端框架依赖，不引入侧边栏仪表盘。"
    };
  }
  return { state: baseState, system: baseSystem, config: baseConfig };
}

function applyDemoMode(mode) {
  demoMode = mode;
  const snap = createDemoSnapshot(mode);
  state = snap.state;
  system = snap.system;
  config = snap.config;
  connected = true;
  driftInputOpen = mode === "drift-input";
  if (mode === "settings") {
    expanded = false;
    panel("settingsPanel", false);
  } else if (mode === "drift") {
    activePanel = "";
    panels.forEach((p) => { p.hidden = true; });
    expanded = true;
    lastAttention = state.pendingDecision.id;
    $("decisionEvidence").open = false;
  } else if (mode === "drift-input") {
    activePanel = "";
    panels.forEach((p) => { p.hidden = true; });
    expanded = false;
    lastAttention = state.pendingDecision.id;
  } else {
    activePanel = "";
    panels.forEach((p) => { p.hidden = true; });
    expanded = false;
  }
  renderSystem();
  if (mode === "drift-input") {
    $("driftInput").focus();
  }
}

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", ...(system ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {}) }, body: JSON.stringify(body) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "操作未完成，请重试。");
  return payload;
}

function toast(message) {
  text("toast", message);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4000);
}

function computeNotchMode(status) {
  if (activePanel) return "settings";
  if (driftInputOpen) return "drift-input";
  const attention = status && ["fork", "drift"].includes(status.ring);
  if (attention && expanded) return "drift";
  if (expanded) return "expanded";
  if (system?.project?.needsSelection || (!system?.observer?.enabled && !state?.mission?.raw)) return "setup";
  if (status?.ring === "resolved") return "resolved";
  return "idle";
}

function sizeNative(mode = $("companion").dataset.mode || "idle") {
  const content = activePanel ? $(activePanel) : $("mainView");
  const compact = !activePanel && !expanded && !driftInputOpen;
  $("companion").dataset.compact = String(compact);
  $("companion").dataset.mode = mode;
  if ($("notchShell")) $("notchShell").dataset.mode = mode;

  let width = 210;
  let height = 34;
  let cornerRadius = 20;

  if (mode === "setup") {
    width = 272;
    height = 38;
    cornerRadius = 20;
  } else if (mode === "resolved") {
    width = 192;
    height = 34;
    cornerRadius = 20;
  } else if (mode === "drift-input") {
    width = 404;
    height = 60;
    cornerRadius = 20;
  } else if (mode === "drift" || mode === "settings" || mode === "expanded") {
    width = 404;
    const headerHeight = $("topbar").offsetHeight || 44;
    height = Math.min(640, headerHeight + (content?.scrollHeight || 180) + 6);
    cornerRadius = 24;
  }

  const sizeKey = `${width}:${height}:${cornerRadius}`;
  if (sizeKey !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width, cornerRadius, topDocked: true });
    lastNativeSize = sizeKey;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) driftInputOpen = false;
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("mainView").hidden = Boolean(name) || !expanded || driftInputOpen;
  $("driftInputBar").hidden = !driftInputOpen || Boolean(name);
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  sizeNative(computeNotchMode(state && system ? companionStatus(state, system, config, connected) : null));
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
  if (minutes < 60) return minutes + " 分钟前更新";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function renderStance() {
  const current = state?.stance || "balance";
  document.querySelectorAll("[data-stance]").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.stance === current));
  });
  text("stanceCaption", STANCE_CAPTIONS[current] || STANCE_CAPTIONS.balance);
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

  if (!attention) driftInputOpen = false;

  if (attention && pending && pending.id !== lastAttention) {
    lastAttention = pending.id;
    expanded = true;
    driftInputOpen = false;
    $("decisionEvidence").open = false;
  }

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  const mode = computeNotchMode(status);

  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  $("companion").dataset.mode = mode;
  if ($("notchShell")) $("notchShell").dataset.mode = mode;

  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Stream E topbar visual indicators
  const showResolvedCheck = mode === "resolved";
  const showAmberPill = mode === "drift";
  $("directionRing").toggleAttribute("hidden", showResolvedCheck);
  $("resolvedCheck").toggleAttribute("hidden", !showResolvedCheck);
  $("amberPill").toggleAttribute("hidden", !showAmberPill);
  $("quickChooseProject").hidden = mode !== "setup";
  $("driftCloseButton").hidden = mode !== "drift";

  if (mode === "idle") {
    const projectLabel = system.project.name || "Hoop";
    text("statusTitle", status.ring === "listening" ? `检查中 · ${projectLabel}` : `对齐中 · ${projectLabel}`);
    text("contextLabel", status.compact);
  } else if (mode === "setup") {
    text("statusTitle", "未绑定项目");
    text("contextLabel", "连接 Codex");
  } else if (mode === "resolved") {
    text("statusTitle", "已拉回");
    text("contextLabel", system.project.name);
  } else if (mode === "drift") {
    text("statusTitle", "方向偏离");
    text("contextLabel", system.project.name);
  } else {
    text("statusTitle", hasTask ? taskName : "Hoop");
    text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : system.project.name + " · Codex");
  }

  $("setupView").hidden = observing || hasTask;
  $("taskView").hidden = !observing && !hasTask;
  text("setupProject", system.project.needsSelection ? "选择项目" : system.project.name);
  text("setupModelSummary", modeled ? config.model : "连接模型");
  text("startObserver", !system.observer.available ? "请先在 Codex 中开始一个任务" : system.project.needsSelection ? "选择工作项目" : modeled ? "开始观察此项目" : "连接模型并开始");
  text("taskHost", system.project.name + " · " + hostName(state.session.host));
  text("sessionsButton", system.selection?.pending ? "观察任务 · " + system.selection.pending + " 条提醒" : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = attention || Boolean(status.receipt);
  $("statusDetail").hidden = attention || Boolean(status.receipt);
  $("connectModel").hidden = !observing || modeled || attention;
  $("retryCheck").hidden = !observing || state.muted || !modeled || !independent || status.ring !== "unknown" || !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;
  text("quickPause", observing ? "暂停观察" : "继续观察");
  $("directionCard").hidden = !attention;

  if (attention && pending) {
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
  }

  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("mainView").hidden = Boolean(activePanel) || !expanded || driftInputOpen;
  $("driftInputBar").hidden = !driftInputOpen || Boolean(activePanel);
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));
  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);

  if (receipt) {
    const copy = receipt.delivery === "received" ? ["原任务已读取纠正内容", "送达的是你确认的完整文字，是否落实仍需查看后续回复。"]
      : receipt.delivery === "manual" ? ["纠正内容已保存", "粘贴到原 Codex 任务后才会生效。"]
      : receipt.delivery === "not-required" ? ["已忽略这条提醒", "不代表接受助手的新方案。"]
      : ["纠正内容已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。尚未确认送达。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => { b.disabled = busy || !connected; });
  renderStance();
  sizeNative(mode);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text("observerSummary", system.observer.error || (system.observer.enabled ? "当前项目 · 已发现 " + system.observer.sessions + " 项任务" : "已暂停"));
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text("analyzerSummary", config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接");
  text("usageSummary", system.usage?.available === false ? "用量统计不可用" : `今日检查 ${system.usage?.requests || 0} 次`);
  renderUsage();
  render();
}

async function loadSystem() {
  if (changingProject || demoMode) return;
  const next = await api("/api/system");
  if (changingProject) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel(); expanded = !next.observer.enabled; lastAttention = "";
  }
  system = next;
  renderSystem();
  if (activePanel === "sessionsPanel") await loadSessions();
}

async function openModel(start = false) {
  if (system.project.needsSelection) { await openProject(); return; }
  try {
    config = demoMode ? config : await api("/api/analyzer");
    modelStartsObserver = start;
    const preset = !config.model || config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash";
    $("modelProvider").value = preset ? "deepseek" : "custom";
    $("customModel").hidden = preset;
    $("keyHelp").hidden = !preset;
    $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : config.endpoint;
    $("analyzerModel").value = preset ? "deepseek-v4-flash" : config.model;
    $("analyzerKey").value = "";
    $("analyzerKey").placeholder = config.hasApiKey ? "已保存；留空表示不修改" : "填写此接口的密钥";
    text("keyStorage", config.keyStorage === "keychain" ? "密钥保存在这台 Mac 的钥匙串中。" : "本系统通过 HOOP_ANALYZER_API_KEY 环境变量提供密钥。");
    text("analyzerStatus", "");
    text("saveModel", start ? "连接并开始观察" : "连接并保存");
    text("modelScope", `${system.project.name} · 使用自己的密钥，按实际用量付费。${start ? "开始后会发送本项目的有限任务摘录。" : "只在已开启观察的项目中检查。"}`);
    panel("analyzerPanel");
  } catch (e) { toast(e.message); }
}

async function openProject() {
  $("projectPath").value = system.project.path;
  text("projectError", "");
  $("nativePicker").hidden = !window.webkit?.messageHandlers?.projectPicker;
  panel("projectPanel");
  if (demoMode) {
    $("recentProjects").textContent = "演示模式下已加载示例项目。";
    sizeNative("settings");
    return;
  }
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = await api("/api/projects");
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
    sizeNative("settings");
  } catch (e) { text("recentProjects", e.message); }
}

async function toggleObserver(enabled) {
  if (demoMode) {
    system.observer.enabled = enabled;
    renderSystem();
    return;
  }
  try {
    system.observer = await api("/api/observer", { enabled });
    expanded = enabled && !state.mission.raw;
    renderSystem();
    panel();
  } catch (e) {
    $("observerToggle").checked = system.observer.enabled;
    toast(e.message);
  }
}

function prepareDecision(action, note = "") {
  if (busy || !state?.pendingDecision) return;
  if (demoMode) {
    if (action === "ignore") {
      applyDemoMode("idle");
      toast("已忽略这条提醒。");
    } else {
      applyDemoMode("resolved");
      toast(note ? "已发送纠偏说明。" : action === "compare" ? "已请求对比方案。" : "已拉回原方向。");
    }
    return;
  }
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
    if (window.webkit?.messageHandlers?.clipboard) await window.webkit.messageHandlers.clipboard.postMessage(value);
    else await navigator.clipboard.writeText(value);
    toast("已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
  }
}

async function submitDecision(target) {
  if (busy) return;
  busy = true;
  render();
  try {
    const payload = await api("/api/decision", {
      action: target.action,
      note: target.note || undefined,
      session_id: target.session,
      decision_id: target.decision
    });
    state = payload.state;
    driftInputOpen = false;
    $("driftInput").value = "";
    if (target.manual) await copyGuidance(payload.result.guidance);
    expanded = target.action !== "ignore" && state.lastDecision?.delivery !== "received";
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
  return { mode: "model", endpoint: $("analyzerEndpoint").value.trim(), model: $("analyzerModel").value.trim(), apiKey: $("analyzerKey").value.trim() };
}

async function saveModel() {
  if (!$("analyzerForm").reportValidity() || busy) return;
  busy = true;
  const controls = [...$("analyzerPanel").querySelectorAll("button, input, select"), $("settingsButton"), $("statusButton")];
  controls.forEach((control) => { control.disabled = true; });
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
    controls.forEach((control) => { control.disabled = false; });
  }
}

async function updateStance(stance) {
  if (!state) return;
  if (demoMode) {
    state.stance = stance;
    renderStance();
    return;
  }
  try {
    state = await api("/api/stance", { stance, session_id: state.session.id });
    render();
  } catch (e) {
    toast(e.message);
  }
}

$("statusButton").onclick = () => {
  if (activePanel) { panel(); render(); return; }
  expanded = !expanded;
  driftInputOpen = false;
  panel();
  render();
};

$("collapseButton").onclick = () => { expanded = false; driftInputOpen = false; panel(); render(); };
$("settingsButton").onclick = () => { if (system) { panel("settingsPanel"); void loadSystem().catch((e) => toast(e.message)); } };
$("quickChooseProject").onclick = () => void openProject();
$("driftCloseButton").onclick = () => {
  if (state?.pendingDecision) prepareDecision("ignore");
  else { expanded = false; panel(); render(); }
};

$("saySomethingButton").onclick = () => {
  driftInputOpen = true;
  expanded = false;
  panel();
  render();
  $("driftInput").focus();
};

$("driftInputForm").onsubmit = (event) => {
  event.preventDefault();
  const note = $("driftInput").value.trim();
  if (!note) return;
  prepareDecision("stay", note);
};

document.querySelectorAll("[data-stance]").forEach((btn) => {
  btn.onclick = () => void updateStance(btn.dataset.stance);
});

document.querySelectorAll("[data-demo]").forEach((btn) => {
  btn.onclick = () => applyDemoMode(btn.dataset.demo);
});

document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });
$("chooseProject").onclick = $("projectEntry").onclick = openProject;

async function chooseProject(path) {
  if (changingProject) return;
  if (path === system.project.path && !system.project.needsSelection) { backPanel(); return; }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = true; });
  try {
    await api("/api/project", { path });
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    lastAttention = ""; expanded = true; panel(); renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (e) { text("projectError", e.message); }
  finally { changingProject = false; $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
}

$("projectForm").onsubmit = (event) => { event.preventDefault(); void chooseProject($("projectPath").value.trim()); };
window.hoopChooseProject = (path) => void chooseProject(path);
$("nativePicker").onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit.messageHandlers.quit.postMessage({});
$("startObserver").onclick = () => system.project.needsSelection ? void openProject() : config?.mode === "model" && config.hasApiKey ? void toggleObserver(true) : void openModel(true);
$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("analyzerEntry").onclick = $("connectModel").onclick = () => void openModel();
$("setupModel").onclick = () => void openModel();

$("modelProvider").onchange = () => {
  const preset = $("modelProvider").value === "deepseek";
  $("customModel").hidden = preset; $("keyHelp").hidden = !preset;
  $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : "";
  $("analyzerModel").value = preset ? "deepseek-v4-flash" : "";
  $("analyzerKey").value = ""; text("analyzerStatus", ""); sizeNative("settings");
};

$("analyzerForm").onsubmit = (event) => { event.preventDefault(); void saveModel(); };
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => { try { state = await api("/api/mute", { session_id: state.session.id, muted: false }); render(); toast("已继续观察此任务。"); } catch (e) { toast(e.message); } };
$("retryCheck").onclick = async () => {
  $("retryCheck").disabled = true;
  try { const result = await api("/api/retry", { session_id: state.session.id }); state = result.state; render(); }
  catch (e) { toast(e.message); }
  finally { $("retryCheck").disabled = false; }
};

function renderUsage() {
  const usage = system.usage || {};
  if (usage.available === false) { text("usageDetails", usage.error); return; }
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`);
}

document.querySelectorAll("[data-decision]").forEach((b) => { b.onclick = () => prepareDecision(b.dataset.decision); });
$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);

function renderSessions() {
  text("sessionsScope", system.project.name + (system.observer.enabled ? " · 新任务自动加入；关闭某项后停止读取和检查。" : " · 项目观察已暂停；开启后按下方开关继续。"));
  text("followState", system.selection?.automatic ? "已开启" : "开启");
  const query = $("sessionSearch").value.trim().toLocaleLowerCase();
  const items = sessions.filter((s) => s.title.toLocaleLowerCase().includes(query));
  const list = $("sessionList");
  const signature = JSON.stringify([items, system.observer.enabled, [...changingSessions], query, Math.floor(Date.now() / 60000)]);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature; list.replaceChildren();
  if (!items.length) { const p = document.createElement("p"); p.className = "field-note"; p.textContent = query ? "没有匹配的任务。" : "在这个项目中开始 Codex 任务后，会自动出现在这里。"; list.append(p); }
  for (const item of items) {
    const row = document.createElement("div"); row.className = "session-item";
    const button = document.createElement("button"); button.className = "session-open";
    const title = document.createElement("strong"); title.textContent = item.title;
    const small = document.createElement("small");
    const activity = !item.observing || !system.observer.enabled ? "已暂停" : item.pending ? "有一条提醒" : item.activity === "running" ? "正在工作" : item.activity === "idle" ? "等待新消息" : "最近无更新";
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)].filter(Boolean).join(" · ");
    button.append(title, small); button.setAttribute("aria-pressed", String(item.selected));
    button.onclick = () => void selectSession(item.id);
    const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "观察“" + item.title + "”"); toggle.checked = item.observing; toggle.disabled = changingSessions.has(item.id);
    toggle.onchange = async () => {
      changingSessions.add(item.id); toggle.disabled = true;
      try {
        await api("/api/mute", { muted: !toggle.checked, session_id: item.id });
        state = await api("/api/state"); render();
      } catch (e) { delete list.dataset.signature; toast(e.message); }
      finally { changingSessions.delete(item.id); await loadSessions().catch((e) => toast(e.message)); }
    };
    row.append(button, toggle); list.append(row);
  }
  sizeNative("settings");
}

async function loadSessions() {
  if (demoMode) {
    sessions = [{ id: "demo-session", title: "Apple 原生刘海翼重构", host: "codex", updatedAt: new Date().toISOString(), pending: false, selected: true, observing: true, activity: "running", independent: true }];
    renderSessions();
    return;
  }
  const project = system.project.path;
  const result = await api("/api/sessions");
  if (project !== system.project.path) return;
  sessions = result; renderSessions();
}

async function selectSession(id) {
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system"); expanded = true; panel(); render();
  } catch (e) { toast(e.message); }
}

$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try { await loadSessions(); panel("sessionsPanel"); } catch (e) { toast(e.message); }
};

$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") { event.preventDefault(); return; }
  if (event.key === "Escape") {
    if (driftInputOpen) {
      driftInputOpen = false;
      expanded = true;
      panel();
      render();
      return;
    }
    if (activePanel) backPanel();
    else { expanded = false; panel(); }
    render();
    return;
  }
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if ($("companion").dataset.mode === "drift" && !activePanel && !busy) {
    if (event.key === "1") { event.preventDefault(); prepareDecision("stay"); }
    else if (event.key === "2") { event.preventDefault(); prepareDecision("compare"); }
    else if (event.key === "3") { event.preventDefault(); $("saySomethingButton").click(); }
  }
});

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

async function boot() {
  if (demoMode && ["idle", "setup", "drift", "drift-input", "resolved", "settings"].includes(demoMode)) {
    applyDemoMode(demoMode);
    return;
  }
  if (location.protocol === "file:") { text("statusTitle", "请通过启动命令打开 Hoop"); text("contextLabel", "在项目文件夹运行 npm start"); return; }
  try {
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
    expanded = false;
    renderSystem();
    const source = new EventSource("/events");
    source.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data);
        if (changingProject || demoMode || next.project.root !== system.project.path) return;
        state = next; connected = true; render();
      } catch {}
    };
    source.onerror = () => { connected = false; render(); };
    setInterval(() => void loadSystem().catch(() => { connected = false; render(); }), 3000);
  } catch (e) {
    text("statusTitle", "Hoop 服务未连接");
    text("contextLabel", "点击重试连接");
    $("statusButton").onclick = () => {
      $("statusButton").onclick = () => { expanded = !expanded; panel(); render(); };
      void boot();
    };
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") { expanded = true; panel(); render(); }
};

window.hoopDemo = applyDemoMode;
boot();
