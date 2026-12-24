import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
const demoParam = new URLSearchParams(location.search).get("demo") || "";

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let driftInputOpen = false;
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

function currentMode(status) {
  if (activePanel) return "panel";
  const attention = status && ["fork", "drift"].includes(status.ring);
  if (attention) return driftInputOpen ? "drift-input" : "drift";
  if (expanded) return "expanded";
  if (!system) return "idle";
  const observing = system.observer.enabled;
  const hasTask = Boolean(state?.mission?.raw);
  if (system.project.needsSelection || (!observing && !hasTask)) return "setup";
  if (status?.ring === "listening") return "checking";
  if (status?.ring === "resolved") return "resolved";
  if (status?.ring === "aligned" || status?.ring === "dormant") return "idle";
  return status?.ring || "idle";
}

function sizeNative(modeOverride) {
  const mode = modeOverride || $("companion").dataset.mode || "idle";
  const frameless = ["idle", "checking", "setup", "resolved", "paused", "unknown", "awaiting"].includes(mode);
  const compact = frameless;
  $("companion").dataset.compact = String(compact);

  let width = 176;
  let height = 36;
  let cornerRadius = 18;

  if (mode === "idle") {
    width = 176;
    height = 36;
    cornerRadius = 18;
  } else if (mode === "checking") {
    width = 188;
    height = 42;
    cornerRadius = 21;
  } else if (mode === "setup") {
    width = 268;
    height = 40;
    cornerRadius = 20;
  } else if (mode === "resolved") {
    width = 196;
    height = 36;
    cornerRadius = 18;
  } else if (mode === "paused" || mode === "unknown" || mode === "awaiting") {
    width = 204;
    height = 36;
    cornerRadius = 18;
  } else if (mode === "drift") {
    width = 436;
    height = Math.max(156, Math.min(420, $("driftSheet").scrollHeight || 156));
    cornerRadius = 24;
  } else if (mode === "drift-input") {
    width = 436;
    height = 50;
    cornerRadius = 20;
  } else {
    const content = activePanel ? $(activePanel) : $("mainView");
    width = 388;
    height = Math.min(640, 54 + (content?.scrollHeight || 220));
    cornerRadius = 22;
  }

  const key = `${width}:${height}:${cornerRadius}:${frameless}`;
  if (key !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height, cornerRadius, frameless });
    lastNativeSize = key;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => {
    p.hidden = p.id !== name;
  });
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  render();
  if (name) $(name).querySelector("button")?.focus();
}

function backPanel() {
  panel(panelHistory.pop() || "", false);
}

function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return minutes + " 分钟前更新";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function openDriftInput() {
  if (!state?.pendingDecision || busy) return;
  driftInputOpen = true;
  render();
  requestAnimationFrame(() => {
    $("driftInput")?.focus();
  });
}

function closeDriftInput() {
  if (!driftInputOpen) return;
  driftInputOpen = false;
  $("driftInput").value = "";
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

  if (!attention) {
    driftInputOpen = false;
    lastAttention = "";
  } else if (pending && pending.id !== lastAttention) {
    lastAttention = pending.id;
    driftInputOpen = false;
    expanded = false;
  }

  const mode = currentMode(status);
  const companion = $("companion");
  companion.dataset.state = status.ring;
  companion.dataset.mode = mode;
  $("auroraRibbon").dataset.state = mode === "setup" ? "dormant" : status.ring;

  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Toggle top-level Stream D3 surfaces
  const showDriftSheet = mode === "drift";
  const showDriftInput = mode === "drift-input";
  const showHudBar = !showDriftSheet && !showDriftInput;
  const showMainView = mode === "expanded" && !activePanel;

  $("hudBar").hidden = !showHudBar;
  $("driftSheet").hidden = !showDriftSheet;
  $("driftInputBar").hidden = !showDriftInput;
  $("mainView").hidden = !showMainView;

  // Compact frameless HUD typography & setup ghost pill
  $("setupActionBtn").hidden = mode !== "setup";
  $("contextLabel").hidden = !(mode === "panel" || mode === "expanded");

  if (mode === "setup") {
    text("statusTitle", "选择项目开始观察");
  } else if (mode === "checking") {
    text("statusTitle", "正在观察…");
  } else if (mode === "resolved") {
    text("statusTitle", "已回到原方向");
  } else if (mode === "idle") {
    text("statusTitle", status.ring === "aligned" ? "方向一致" : hasTask ? "方向一致" : status.compact || "方向一致");
  } else if (mode === "panel" || mode === "expanded") {
    text("statusTitle", hasTask ? taskName : "Hoop");
    text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : system.project.name + " · Codex");
  } else {
    text("statusTitle", status.compact);
  }

  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").setAttribute("aria-expanded", String(mode === "expanded"));

  // Drift intervention sheet copy
  if (attention && pending) {
    text("driftEyebrow", pending.kind === "fork" ? "方向分叉" : "方向偏移");
    text("difference", pending.reasons?.[0] || pending.why || "当前方案与你的原定方向存在差异");
    const subcopy = pending.agentDirection
      ? `助手正转向：${pending.agentDirection}`
      : pending.humanDirection
        ? `原定方向：${pending.humanDirection}`
        : "确认是否继续沿用原定方向，或先对比两种方案。";
    text("driftSubcopy", subcopy);
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
  }

  // Secondary expanded view content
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
  text("taskHost", system.project.name + " · " + hostName(state.session.host));
  text("sessionsButton", system.selection?.pending ? "观察任务 · " + system.selection.pending + " 条提醒" : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = Boolean(status.receipt);
  $("statusDetail").hidden = Boolean(status.receipt);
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
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  $("receipt").hidden = !receipt || attention;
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
    b.disabled = busy || !connected;
  });
  $("driftSpeakBtn").disabled = busy || !connected;
  $("driftSendBtn").disabled = busy || !connected;

  sizeNative(mode);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error || (system.observer.enabled ? "当前项目 · 已发现 " + system.observer.sessions + " 项任务" : "已暂停")
  );
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text("analyzerSummary", config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接");
  text("usageSummary", system.usage?.available === false ? "用量统计不可用" : `今日检查 ${system.usage?.requests || 0} 次`);
  renderUsage();
  render();
}

async function loadSystem() {
  if (changingProject || demoParam) return;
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
  if (demoParam) {
    panel("analyzerPanel");
    return;
  }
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
  if (demoParam) {
    $("recentProjects").textContent = "演示模式：可选择最近项目或填写路径。";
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
    sizeNative();
  } catch (e) {
    text("recentProjects", e.message);
  }
}

async function toggleObserver(enabled) {
  if (demoParam) {
    system.observer.enabled = enabled;
    renderSystem();
    return;
  }
  try {
    system.observer = await api("/api/observer", { enabled });
    expanded = false;
    renderSystem();
    panel();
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
    if (window.webkit?.messageHandlers?.clipboard) await window.webkit.messageHandlers.clipboard.postMessage(value);
    else await navigator.clipboard.writeText(value);
    toast("已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
  }
}

async function submitDecision(target) {
  if (busy) return;
  if (demoParam) {
    state.pendingDecision = null;
    state.status = "resolved";
    state.trajectory.updatedAt = new Date(Date.now() - 1000).toISOString();
    state.lastDecision = {
      id: "demo-response",
      decisionId: target.decision,
      action: target.action,
      guidance: target.note || "已按原定方向继续。",
      delivery: target.action === "ignore" ? "not-required" : "received",
      at: new Date().toISOString()
    };
    driftInputOpen = false;
    $("driftInput").value = "";
    render();
    return;
  }
  busy = true;
  render();
  try {
    const body = {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision,
      ...(target.note ? { note: target.note } : {})
    };
    const payload = await api("/api/decision", body);
    state = payload.state;
    driftInputOpen = false;
    $("driftInput").value = "";
    if (target.manual && payload.result?.guidance) await copyGuidance(payload.result.guidance);
    expanded = target.action !== "ignore" && state.lastDecision?.delivery === "manual";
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

$("statusButton").onclick = () => {
  if (activePanel) {
    panel();
    return;
  }
  expanded = !expanded;
  panel();
};
$("setupActionBtn").onclick = () => void openProject();
$("collapseButton").onclick = () => {
  expanded = false;
  panel();
};
$("settingsButton").onclick = () => {
  if (!system) return;
  if (activePanel === "settingsPanel") {
    panel();
    return;
  }
  panel("settingsPanel");
  void loadSystem().catch((e) => toast(e.message));
};
document.querySelectorAll("[data-close]").forEach((b) => {
  b.onclick = backPanel;
});
$("chooseProject").onclick = $("projectEntry").onclick = openProject;

async function chooseProject(path) {
  if (changingProject) return;
  if (path === system.project.path && !system.project.needsSelection) {
    backPanel();
    return;
  }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => {
    b.disabled = true;
  });
  try {
    await api("/api/project", { path });
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    lastAttention = "";
    expanded = false;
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
  sizeNative();
};
$("analyzerForm").onsubmit = (event) => {
  event.preventDefault();
  void saveModel();
};
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => {
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已继续观察此任务。");
  } catch (e) {
    toast(e.message);
  }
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
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text(
    "usageDetails",
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`
  );
}

document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
$("driftSpeakBtn").onclick = openDriftInput;
$("driftEscBtn").onclick = closeDriftInput;
$("driftInputBar").onsubmit = (event) => {
  event.preventDefault();
  const note = $("driftInput").value.trim();
  if (!note) {
    $("driftInput").focus();
    return;
  }
  prepareDecision("stay", note);
};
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
  if (demoParam) return;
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
  } catch (e) {
    toast(e.message);
  }
}

$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try {
    await loadSessions();
    panel("sessionsPanel");
  } catch (e) {
    toast(e.message);
  }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (driftInputOpen) {
      event.preventDefault();
      closeDriftInput();
      return;
    }
    if (activePanel) {
      event.preventDefault();
      backPanel();
      return;
    }
    if (expanded) {
      event.preventDefault();
      expanded = false;
      panel();
    }
    return;
  }

  const typing = Boolean(event.target?.closest?.("input, textarea, select, [contenteditable]"));
  if (typing || event.metaKey || event.ctrlKey || event.altKey || activePanel || driftInputOpen) return;
  if ($("companion").dataset.mode !== "drift") return;

  if (event.key === "1") {
    event.preventDefault();
    prepareDecision("stay");
  } else if (event.key === "2") {
    event.preventDefault();
    prepareDecision("compare");
  } else if (event.key === "3") {
    event.preventDefault();
    openDriftInput();
  }
});

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

function bootDemo(mode) {
  const now = new Date().toISOString();
  const baseState = {
    project: { root: "/Users/demo/Hoop" },
    session: { id: "demo-session", title: "重构导航栏交互与无框悬浮层", host: "codex" },
    mission: { raw: "保持极简顶部导航，不要引入独立侧边栏和多余配置项。", summary: "保持极简顶部导航" },
    observation: { source: "codex-local", checkingUntil: 0, queued: false, sleeping: false, error: "", lastEventAt: now, evidence: [] },
    trajectory: { summary: "沿用现有顶部导航结构", updatedAt: new Date(Date.now() - 2000).toISOString() },
    alignment: { score: 0.94, reasons: [] },
    status: "aligned",
    muted: false,
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };
  const baseSystem = {
    project: { name: "Hoop", path: "/Users/demo/Hoop", needsSelection: false },
    selection: { automatic: true, pending: 0 },
    usage: { available: true, requests: 12, completed: 12, failed: 0, inputTokens: 18420, outputTokens: 2150 },
    observer: { available: true, enabled: true, sessions: 2, error: "" }
  };
  const baseConfig = { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", hasApiKey: true, keyStorage: "keychain" };

  if (mode === "checking") {
    baseState.observation.checkingUntil = Date.now() + 60_000;
  } else if (mode === "setup") {
    baseSystem.project.needsSelection = true;
    baseSystem.observer.enabled = false;
    baseState.mission.raw = "";
  } else if (mode === "drift" || mode === "drift-input") {
    baseState.status = "drift";
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      reasons: ["助手准备新建独立的侧边配置抽屉"],
      why: "这与你最初“保持极简顶部导航、不引入侧边栏”的要求相冲突。",
      humanDirection: "保持极简顶部导航，不要引入独立侧边栏和多余配置项。",
      agentDirection: "新增左侧固定导航栏并拆出独立设置中心页面"
    };
    baseSystem.selection.pending = 1;
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-resolved-1",
      decisionId: "demo-drift-1",
      action: "stay",
      guidance: "请沿用现有极简顶部导航，不要新建独立侧边栏。",
      delivery: "received",
      at: now
    };
  }

  state = baseState;
  system = baseSystem;
  config = baseConfig;
  connected = true;
  renderSystem();
  if (mode === "drift-input") openDriftInput();
  if (mode === "settings") panel("settingsPanel");
}

async function boot() {
  if (demoParam) {
    bootDemo(demoParam);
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
    setInterval(() => void loadSystem().catch(() => {
      connected = false;
      render();
    }), 3000);
  } catch {
    text("statusTitle", "Hoop 服务未连接");
    text("contextLabel", "点击重试连接");
    $("statusButton").onclick = () => {
      $("statusButton").onclick = () => {
        expanded = !expanded;
        panel();
      };
      void boot();
    };
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") {
    expanded = true;
    panel();
  }
};

boot();
