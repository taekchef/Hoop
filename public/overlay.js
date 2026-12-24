import { companionStatus, eclipseHudSpec } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
let state;
let system;
let config;
let connected = false;
let expanded = false;
let inputOpen = false;
let activePanel = "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let previousReceipt;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let previewMode = "";
let suppressOrbClick = false;
const panelHistory = [];
const changingSessions = new Set();
const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(system ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {})
    },
    body: JSON.stringify(body)
  });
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

function currentHudSpec(status) {
  const observing = Boolean(system?.observer?.enabled);
  const hasTask = Boolean(state?.mission?.raw);
  const setup = !observing && !hasTask;
  return eclipseHudSpec(status, { expanded, activePanel, inputOpen, setup });
}

function sizeNative(spec) {
  const hud = spec || currentHudSpec(state && system ? companionStatus(state, system, config, connected) : { ring: "dormant" });
  const content = activePanel ? $(activePanel) : $("mainView");
  const compact = hud.compact;
  $("companion").dataset.compact = String(compact);
  const width = hud.width;
  const height = compact ? hud.height : Math.min(660, 65 + content.scrollHeight);
  const radius = hud.radius;
  const signature = `${width}:${height}:${radius}:${hud.mode}`;
  if (signature !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width, radius, mode: hud.mode });
    lastNativeSize = signature;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) inputOpen = false;
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("mainView").hidden = Boolean(name) || !expanded;
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  sizeNative();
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

function openDirectiveInput() {
  if (!state?.pendingDecision && previewMode !== "drift" && previewMode !== "drift-input") return;
  expanded = false;
  activePanel = "";
  panels.forEach((p) => { p.hidden = true; });
  inputOpen = true;
  render();
  requestAnimationFrame(() => {
    const input = $("directiveInput");
    input?.focus();
    input?.select?.();
  });
}

function closeDirectiveInput() {
  if (!inputOpen) return;
  inputOpen = false;
  render();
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

  if (!attention && inputOpen) inputOpen = false;
  if (attention && pending && pending.id !== lastAttention) {
    lastAttention = pending.id;
    expanded = false;
    inputOpen = false;
    if (activePanel) panel("", false);
    $("decisionEvidence").open = true;
  }

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  const hud = currentHudSpec(status);
  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  $("companion").dataset.hud = hud.mode;

  const orbTitle = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").title = orbTitle;
  $("statusButton").setAttribute("aria-label", orbTitle);
  $("statusButton").setAttribute("aria-expanded", String(expanded || Boolean(activePanel)));
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing, mode: hud.mode });

  // Compact wing label (thinking / resolved)
  text("hudCompactLabel", hud.label || status.compact);

  // Drift two-tier wing copy
  if (attention && pending) {
    text("driftEyebrow", pending.kind === "fork" ? "方向分叉" : "偏航提醒");
    text("driftSummary", pending.reasons?.[0] || pending.why || pending.title || "检测到与原定方向存在偏离");
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
  }

  // Expanded / panel header & views
  text("statusTitle", hasTask ? taskName : "Hoop");
  text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : system.project.name + " · Codex");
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
  $("mainView").hidden = Boolean(activePanel) || !expanded;
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));
  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);

  if (receipt) {
    const copy = receipt.delivery === "received"
      ? ["原任务已读取纠正内容", "送达的是你确认的完整文字，是否落实仍需查看后续回复。"]
      : receipt.delivery === "manual"
        ? ["纠正内容已保存", "粘贴到原 Codex 任务后才会生效。"]
        : receipt.delivery === "not-required"
          ? ["已忽略这条提醒", "不代表接受助手的新方案。"]
          : ["纠正内容已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。尚未确认送达。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => { b.disabled = busy || !connected; });
  document.querySelectorAll("[data-action='say']").forEach((b) => { b.disabled = busy || !connected; });
  if ($("directiveSubmit")) $("directiveSubmit").disabled = busy || !connected;
  sizeNative(hud);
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
  if (system.project.needsSelection) { await openProject(); return; }
  try {
    config = await api("/api/analyzer");
    modelStartsObserver = start;
    const preset = !config.model || (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");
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
    sizeNative();
  } catch (e) { text("recentProjects", e.message); }
}

async function toggleObserver(enabled) {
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
  if (previewMode) {
    applyPreviewState("resolved");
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
    inputOpen = false;
    if ($("directiveInput")) $("directiveInput").value = "";
    if (target.manual) await copyGuidance(payload.result.guidance);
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

function collapseToOrb() {
  inputOpen = false;
  expanded = false;
  panel();
  render();
}

$("statusButton").onclick = () => {
  if (suppressOrbClick) { suppressOrbClick = false; return; }
  if (inputOpen) { closeDirectiveInput(); return; }
  expanded = !expanded;
  panel();
  render();
};

$("driftExpandBtn").onclick = () => {
  inputOpen = false;
  expanded = true;
  panel();
  render();
};

$("closeExpandedBtn").onclick = collapseToOrb;
$("collapseButton").onclick = collapseToOrb;
$("settingsButton").onclick = () => {
  if (system) {
    panel("settingsPanel");
    void loadSystem().catch((e) => toast(e.message));
  }
};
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
    lastAttention = "";
    expanded = true;
    panel();
    renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (e) {
    text("projectError", e.message);
  } finally {
    changingProject = false;
    $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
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
  $("customModel").hidden = preset;
  $("keyHelp").hidden = !preset;
  $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : "";
  $("analyzerModel").value = preset ? "deepseek-v4-flash" : "";
  $("analyzerKey").value = "";
  text("analyzerStatus", "");
  sizeNative();
};
$("analyzerForm").onsubmit = (event) => { event.preventDefault(); void saveModel(); };
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => {
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已继续观察此任务。");
  } catch (e) { toast(e.message); }
};
$("retryCheck").onclick = async () => {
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
  if (usage.available === false) { text("usageDetails", usage.error); return; }
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`);
}

document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
document.querySelectorAll("[data-action='say']").forEach((b) => {
  b.onclick = () => openDirectiveInput();
});

$("directiveForm").onsubmit = (event) => {
  event.preventDefault();
  const note = $("directiveInput").value.trim();
  if (!note) {
    $("directiveInput").focus();
    return;
  }
  prepareDecision("stay", note);
};

$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);

function renderSessions() {
  text("sessionsScope", system.project.name + (system.observer.enabled ? " · 新任务自动加入；关闭某项后停止读取和检查。" : " · 项目观察已暂停；开启后按下方开关继续。"));
  text("followState", system.selection?.automatic ? "已开启" : "开启");
  const query = $("sessionSearch").value.trim().toLocaleLowerCase();
  const items = sessions.filter((s) => s.title.toLocaleLowerCase().includes(query));
  const list = $("sessionList");
  const signature = JSON.stringify([items, system.observer.enabled, [...changingSessions], query, Math.floor(Date.now() / 60000)]);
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
    const activity = !item.observing || !system.observer.enabled ? "已暂停" : item.pending ? "有一条提醒" : item.activity === "running" ? "正在工作" : item.activity === "idle" ? "等待新消息" : "最近无更新";
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)].filter(Boolean).join(" · ");
    button.append(title, small);
    button.setAttribute("aria-pressed", String(item.selected));
    button.onclick = () => void selectSession(item.id);
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "观察“" + item.title + "”");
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
  sizeNative();
}

async function loadSessions() {
  const project = system.project.path;
  const result = await api("/api/sessions");
  if (project !== system.project.path) return;
  sessions = result;
  renderSessions();
}

async function selectSession(id) {
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system");
    expanded = true;
    panel();
    render();
  } catch (e) { toast(e.message); }
}

$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try {
    await loadSessions();
    panel("sessionsPanel");
  } catch (e) { toast(e.message); }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

// Keyboard shortcuts: 1 (拉回) / 2 (对比) / 3 (说一句) / Enter (发送) / Esc (收起)
document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  const tag = event.target?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;

  if (event.key === "Escape") {
    event.preventDefault();
    if (inputOpen) {
      closeDirectiveInput();
      return;
    }
    if (activePanel) {
      backPanel();
      return;
    }
    if (expanded) {
      expanded = false;
      panel();
      render();
    }
    return;
  }

  if (typing || event.metaKey || event.ctrlKey || event.altKey || activePanel) return;

  const hasPending = Boolean(state?.pendingDecision);
  if (!hasPending) return;

  if (event.key === "1") {
    event.preventDefault();
    prepareDecision("stay");
  } else if (event.key === "2") {
    event.preventDefault();
    prepareDecision("compare");
  } else if (event.key === "3") {
    event.preventDefault();
    openDirectiveInput();
  }
});

// Pointer drag support for standalone browser HUD (native macOS uses performWindowDragWithEvent)
(function enableBrowserDrag() {
  if (document.documentElement.classList.contains("native-glass")) return;
  const shell = $("hudShell");
  const companion = $("companion");
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let offsetX = 0;
  let offsetY = 0;

  shell.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.target.closest("input, textarea, select, .hud-btn, .directive-submit, .icon-button, .drift-more-btn")) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    startY = event.clientY;
    shell.setPointerCapture?.(event.pointerId);
  });

  shell.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    companion.style.transform = `translate3d(${offsetX + dx}px, ${offsetY + dy}px, 0)`;
  });

  const endDrag = (event) => {
    if (!dragging) return;
    if (moved) {
      offsetX += event.clientX - startX;
      offsetY += event.clientY - startY;
      suppressOrbClick = true;
      setTimeout(() => { suppressOrbClick = false; }, 0);
    }
    dragging = false;
  };
  shell.addEventListener("pointerup", endDrag);
  shell.addEventListener("pointercancel", endDrag);
})();

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

// Deterministic preview state injector for 2× Retina visual verification (?preview=<mode>)
function applyPreviewState(mode) {
  previewMode = mode;
  connected = true;
  const nowIso = new Date().toISOString();
  system = {
    project: { name: "hoop-agent-loop", path: "/app/Hoop", needsSelection: false },
    observer: { enabled: mode !== "setup", available: true, sessions: 2, error: "" },
    selection: { automatic: true, pending: mode === "drift" || mode === "drift-input" ? 1 : 0 },
    usage: { available: true, requests: 6, completed: 6, failed: 0, inputTokens: 4820, outputTokens: 960 }
  };
  config = { mode: "model", model: "deepseek-v4-flash", endpoint: "https://api.deepseek.com", hasApiKey: true, keyStorage: "keychain" };
  state = {
    project: { root: "/app/Hoop" },
    session: { id: "preview-a3", title: "重构导出模块并保留纯本地离线架构", host: "codex" },
    mission: { raw: mode === "setup" ? "" : "保留本地单文件 SQLite 存储，不要引入云端同步服务", summary: "保留本地 SQLite 存储" },
    observation: {
      source: "codex-local",
      checkingUntil: mode === "thinking" ? Date.now() + 60_000 : 0,
      queued: false,
      sleeping: false,
      error: "",
      lastEventAt: nowIso,
      evidence: []
    },
    trajectory: { summary: "", rationale: "", updatedAt: "2026-12-24T11:59:00Z" },
    alignment: { score: mode === "idle" ? 0.94 : null, reasons: [] },
    status: mode === "idle" ? "aligned" : mode === "resolved" ? "resolved" : mode === "thinking" ? "listening" : "drift",
    muted: false,
    pendingDecision: (mode === "drift" || mode === "drift-input") ? {
      id: "dec-a3-preview",
      kind: "drift",
      title: "检测到方向偏离",
      humanDirection: "保留本地单文件 SQLite 存储，不要引入云端同步服务。",
      agentDirection: "我打算接入 Supabase 云端数据库并重写整个同步层。",
      reasons: ["打算将本地 SQLite 替换为云端同步"],
      why: "打算将本地 SQLite 替换为云端同步"
    } : null,
    lastDecision: mode === "resolved" ? {
      id: "resp-a3-preview",
      action: "stay",
      guidance: "请保持本地单文件 SQLite 方案，不要引入云端同步。",
      delivery: "received",
      at: "2026-12-24T12:00:00Z"
    } : null,
    updatedAt: nowIso
  };
  expanded = mode === "setup" || mode === "expanded";
  inputOpen = mode === "drift-input";
  activePanel = "";
  panels.forEach((p) => { p.hidden = true; });
  lastAttention = state.pendingDecision?.id || "";
  renderSystem();
  if (mode === "drift-input" && $("directiveInput")) {
    $("directiveInput").value = "";
  }
}

window.hoopPreview = applyPreviewState;

async function boot() {
  const initialPreview = new URLSearchParams(location.search).get("preview");
  if (initialPreview) {
    applyPreviewState(initialPreview);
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
    expanded = !system.observer.enabled && !state.mission.raw;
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
    source.onerror = () => { connected = false; render(); };
    setInterval(() => void loadSystem().catch(() => { connected = false; render(); }), 3000);
  } catch {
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

boot();
