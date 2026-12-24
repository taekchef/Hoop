import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

const MODE_SPECS = {
  idle: { width: 200, height: 38, radius: 9 },
  setup: { width: 276, height: 42, radius: 10 },
  drift: { width: 436, height: 168, radius: 12 },
  "drift-input": { width: 436, height: 54, radius: 10 },
  resolved: { width: 216, height: 38, radius: 9 },
  compare: { width: 436, height: 296, radius: 12 },
  expanded: { width: 400, height: 340, radius: 12 },
  panel: { width: 400, height: 420, radius: 12 }
};

const demoMode = new URLSearchParams(location.search).get("demo") || "";

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let compareOpen = false;
let steerInputOpen = false;
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeGeometry = "";
let previousReceipt;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
const panelHistory = [];
const changingSessions = new Set();

const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => {
  const node = $(id);
  if (node) node.textContent = value || "";
};

function flashKey(button) {
  if (!button) return;
  button.classList.add("is-pressed");
  setTimeout(() => button.classList.remove("is-pressed"), 110);
}

function buildDemoFixtures(mode) {
  const now = new Date().toISOString();
  const baseSystem = {
    project: { name: "hoop", path: "/Users/demo/Hoop", needsSelection: mode === "setup" },
    session: { id: "demo-1", host: "codex", title: "仅补齐单测" },
    selection: { automatic: true, pending: ["drift", "drift-input", "compare"].includes(mode) ? 1 : 0 },
    usage: { available: true, requests: 4, completed: 4, failed: 0, inputTokens: 1840, outputTokens: 290 },
    observer: { enabled: mode !== "setup", available: true, sessions: 2, error: "" }
  };
  const baseConfig = { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", hasApiKey: true, keyStorage: "keychain" };
  const baseState = {
    project: { root: "/Users/demo/Hoop" },
    session: { id: "demo-1", host: "codex", title: "仅补齐单测" },
    mission: { raw: mode === "setup" ? "" : "仅补齐单测，不要改动核心配置与运行时文件。", summary: "仅补齐单测" },
    status: "aligned",
    muted: false,
    alignment: { score: 0.94 },
    trajectory: { updatedAt: now },
    observation: { source: "codex-local", lastEventAt: now, queued: false, checkingUntil: 0, sleeping: false, error: "", evidence: [] },
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };

  if (["drift", "drift-input", "compare"].includes(mode)) {
    baseState.status = "drift";
    baseState.alignment.score = 0.28;
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      reasons: ["偏离原定目标：正在修改非测试文件"],
      why: "偏离原定目标：正在修改非测试文件",
      humanDirection: "仅补齐单测",
      agentDirection: "改动 config.mjs"
    };
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-resolved-1",
      action: "stay",
      at: now,
      delivery: "received",
      guidance: "请仅补齐单测，保持 config.mjs 不变。"
    };
  }
  return { state: baseState, system: baseSystem, config: baseConfig };
}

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
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3600);
}

function resolveMode(status, hasTask) {
  if (activePanel) return "panel";
  if (expanded) return "expanded";
  const attention = ["fork", "drift"].includes(status.ring);
  if (attention) {
    if (steerInputOpen) return "drift-input";
    if (compareOpen) return "compare";
    return "drift";
  }
  if (status.ring === "resolved") return "resolved";
  if (system.project.needsSelection || (!system.observer.enabled && !hasTask)) return "setup";
  return "idle";
}

function sizeNative(mode) {
  const companion = $("companion");
  const currentMode = mode || companion.dataset.mode || "idle";
  const spec = MODE_SPECS[currentMode] || MODE_SPECS.idle;
  let width = spec.width;
  let height = spec.height;
  const radius = spec.radius;

  if (currentMode === "compare") {
    height = Math.min(460, Math.max(220, $("driftModule").scrollHeight + 4));
  } else if (currentMode === "expanded") {
    height = Math.min(620, Math.max(180, $("mainView").scrollHeight + 4));
  } else if (currentMode === "panel" && activePanel) {
    height = Math.min(620, Math.max(220, $(activePanel).scrollHeight + 4));
  }

  const compact = ["idle", "setup", "resolved", "drift-input"].includes(currentMode);
  companion.dataset.compact = String(compact);

  const signature = `${width}:${height}:${radius}`;
  if (signature !== lastNativeGeometry) {
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height, radius });
    lastNativeGeometry = signature;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  render();
  if (name) $(name).querySelector("button, input")?.focus();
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

function idleTelemetry(status, hasTask) {
  switch (status.ring) {
    case "aligned": return { angle: "0°", label: "轨道正常", accent: "#F5F7FA" };
    case "listening": return { angle: "··", label: "正在检查", accent: "#FF5500" };
    case "paused": return { angle: "II", label: "已暂停", accent: "#9CA3AF" };
    case "awaiting": return { angle: "→", label: "待送达", accent: "#FF5500" };
    case "unknown": return { angle: "--", label: connected ? "待检查" : "未连接", accent: "#9CA3AF" };
    default: return { angle: "0°", label: hasTask ? "轨道正常" : "等待任务", accent: "#F5F7FA" };
  }
}

function updateDriftScale(pending) {
  const isDrift = pending?.kind === "drift";
  const angleText = isDrift ? "+32°" : "+18°";
  const pointerX = isDrift ? 124 : 104;
  text("driftAngle", angleText);
  const pointer = $("driftPointer");
  if (pointer) pointer.setAttribute("points", `${pointerX},1 ${pointerX + 5},7 ${pointerX - 5},7`);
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

  if (attention && pending && pending.id !== lastAttention) {
    lastAttention = pending.id;
    steerInputOpen = false;
    compareOpen = false;
    expanded = false;
    if (activePanel && !demoMode) {
      activePanel = "";
      panels.forEach((p) => { p.hidden = true; });
    }
  }
  if (!attention) {
    steerInputOpen = false;
    compareOpen = false;
  }

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  const mode = resolveMode(status, hasTask);
  const companion = $("companion");
  companion.dataset.state = status.ring;
  companion.dataset.mode = mode;

  // Toggle five core hardware surfaces + drawer
  $("idleBar").hidden = mode !== "idle";
  $("setupBar").hidden = mode !== "setup";
  $("driftModule").hidden = mode !== "drift" && mode !== "compare";
  $("driftInputBar").hidden = mode !== "drift-input";
  $("resolvedBar").hidden = mode !== "resolved";
  $("mainView").hidden = mode !== "expanded";
  panels.forEach((p) => { p.hidden = mode !== "panel" || p.id !== activePanel; });

  // Idle telemetry
  const idle = idleTelemetry(status, hasTask);
  text("idleAngle", idle.angle);
  text("idleStatusText", idle.label);
  const centerTick = $("idleRulerCenter");
  if (centerTick) centerTick.setAttribute("stroke", idle.accent);
  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").setAttribute("aria-expanded", String(expanded));

  // Setup telemetry
  text("setupStandbyText", system.project.needsSelection ? "未绑定项目 · STANDBY" : `${system.project.name} · STANDBY`);
  text("setupActionKey", system.project.needsSelection ? "选项目" : "开始");

  // Drift & Compare telemetry
  if (attention && pending) {
    const badge = pending.kind === "drift" ? "DRIFT" : "FORK";
    text("driftTag", `${badge} · ${system.project.name}`);
    updateDriftScale(pending);
    text("difference", pending.reasons?.[0] || pending.why || "检测到方向偏离");
    const orig = (pending.humanDirection || "原定目标").replace(/\s+/g, " ").trim();
    const curr = (pending.agentDirection || "当前改动").replace(/\s+/g, " ").trim();
    text("driftOrigText", `原定：${orig}`);
    text("driftCurrText", `当前：${curr}`);
    text("humanDirection", pending.humanDirection || orig);
    text("agentDirection", pending.agentDirection || curr);
    $("compareDrawer").hidden = mode !== "compare";
    text("keyCompare", mode === "compare" ? "[2] 比较方案" : "[2] 对比");
  } else {
    $("compareDrawer").hidden = true;
  }

  // Resolved telemetry
  text("resolvedStatusText", "已回到轨道 · 0°");

  // Drawer views
  $("setupView").hidden = observing || hasTask;
  $("taskView").hidden = !observing && !hasTask;
  text("drawerHeaderCode", observing || hasTask ? `HOOP // ${system.project.name.toUpperCase()}` : "HOOP // SETUP");
  text("setupProject", system.project.needsSelection ? "选择项目" : system.project.name);
  text("setupModelSummary", modeled ? config.model : "连接模型");
  text("startObserver", !system.observer.available ? "请先在 Codex 中开始一个任务" : system.project.needsSelection ? "选择工作项目" : modeled ? "开始观察此项目" : "连接模型并开始");
  text("taskHost", `${system.project.name} · ${hostName(state.session.host)}`);
  text("sessionsButton", system.selection?.pending ? `观察任务 · ${system.selection.pending} 条提醒` : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  text("statusTitle", hasTask ? taskName : "Hoop");
  text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : `${system.project.name} · Codex`);
  $("taskStatus").hidden = Boolean(receipt);
  $("statusDetail").hidden = Boolean(receipt);
  $("connectModel").hidden = !observing || modeled || attention;
  $("retryCheck").hidden = !observing || state.muted || !modeled || !independent || status.ring !== "unknown" || !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;
  text("quickPause", observing ? "暂停观察" : "继续观察");
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));

  $("receipt").hidden = !receipt;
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

  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });
  document.querySelectorAll("[data-decision]").forEach((b) => { b.disabled = busy || !connected; });
  sizeNative(mode);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text("observerSummary", system.observer.error || (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停"));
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
    panel();
    expanded = false;
    lastAttention = "";
  }
  system = next;
  renderSystem();
  if (activePanel === "sessionsPanel") await loadSessions();
}

async function openModel(start = false) {
  if (system.project.needsSelection) { await openProject(); return; }
  try {
    if (!demoMode) config = await api("/api/analyzer");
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
  const hasNativePicker = Boolean(window.webkit?.messageHandlers?.projectPicker);
  $("nativePickerWrap").hidden = !hasNativePicker;
  panel("projectPanel");
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = demoMode
      ? [{ name: "hoop", path: "/Users/demo/Hoop" }, { name: "excerpt-notebook", path: "/Users/demo/excerpt-notebook" }]
      : await api("/api/projects");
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
      $("projectPathDetails").open = !hasNativePicker;
    }
    sizeNative("panel");
  } catch (e) { text("recentProjects", e.message); }
}

async function toggleObserver(enabled) {
  if (demoMode) {
    system.observer.enabled = enabled;
    renderSystem();
    panel();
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

async function copyGuidance(value) {
  try {
    if (window.webkit?.messageHandlers?.clipboard) await window.webkit.messageHandlers.clipboard.postMessage(value);
    else await navigator.clipboard.writeText(value);
    toast("已复制纠正指令，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板，可展开查看并手动复制。");
  }
}

async function submitDecision({ action, note = "" }) {
  if (busy || !state?.pendingDecision) return;
  const target = {
    action,
    note: note.trim(),
    session: state.session.id,
    decision: state.pendingDecision.id,
    manual: action !== "ignore" && state.observation.source === "codex-local"
  };

  if (demoMode) {
    const now = new Date().toISOString();
    state.pendingDecision = null;
    steerInputOpen = false;
    compareOpen = false;
    if (action === "ignore") {
      state.status = "aligned";
      state.lastDecision = { id: "demo-ignore", action: "ignore", at: now, delivery: "not-required" };
    } else {
      state.status = "resolved";
      state.lastDecision = {
        id: "demo-res",
        action,
        at: now,
        delivery: "received",
        guidance: target.note || "请回到原定方向：仅补齐单测。"
      };
    }
    render();
    return;
  }

  busy = true;
  render();
  try {
    const payload = await api("/api/decision", {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision,
      ...(target.note ? { note: target.note } : {})
    });
    state = payload.state;
    steerInputOpen = false;
    compareOpen = false;
    if (target.manual && payload.result?.guidance) await copyGuidance(payload.result.guidance);
    expanded = false;
    panel();
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    render();
  }
}

function enterSteerInput() {
  if (!state?.pendingDecision) return;
  steerInputOpen = true;
  compareOpen = false;
  render();
  const input = $("steerInput");
  input.value = "";
  input.focus();
}

function exitSteerInput() {
  steerInputOpen = false;
  render();
}

function toggleCompareOrSubmit() {
  if (!state?.pendingDecision) return;
  if (!compareOpen) {
    compareOpen = true;
    steerInputOpen = false;
    render();
  } else {
    void submitDecision({ action: "compare" });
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

async function chooseProject(projectPath) {
  if (changingProject) return;
  if (demoMode) {
    system.project.needsSelection = false;
    system.project.path = projectPath;
    system.project.name = projectPath.split("/").filter(Boolean).pop() || "hoop";
    system.observer.enabled = true;
    panel();
    renderSystem();
    return;
  }
  if (projectPath === system.project.path && !system.project.needsSelection) { backPanel(); return; }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = true; });
  try {
    await api("/api/project", { path: projectPath });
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
    $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
}

function renderUsage() {
  const usage = system.usage || {};
  if (usage.available === false) { text("usageDetails", usage.error); return; }
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`);
}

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
    button.type = "button";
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
    toggle.setAttribute("aria-label", `观察“${item.title}”`);
    toggle.checked = item.observing;
    toggle.disabled = changingSessions.has(item.id);
    toggle.onchange = async () => {
      if (demoMode) { item.observing = toggle.checked; return; }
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
    sessions = [{ id: "demo-1", title: "仅补齐单测", observing: true, selected: true, pending: Boolean(state.pendingDecision), activity: "running", updatedAt: new Date().toISOString() }];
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
  if (demoMode) { panel(); return; }
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system");
    expanded = true;
    panel();
  } catch (e) { toast(e.message); }
}

// Event Wiring
$("statusButton").onclick = () => { expanded = !expanded; panel(); };
$("resolvedButton").onclick = () => { expanded = !expanded; panel(); };
$("setupScreenButton").onclick = () => { expanded = true; panel(); };
$("setupActionKey").onclick = () => {
  flashKey($("setupActionKey"));
  if (system?.project?.needsSelection) void openProject();
  else { expanded = true; panel(); }
};
$("collapseButton").onclick = () => { expanded = false; panel(); };
$("settingsButton").onclick = $("drawerSettingsBtn").onclick = () => {
  if (!system) return;
  panel("settingsPanel");
  void loadSystem().catch((e) => toast(e.message));
};
document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });
$("chooseProject").onclick = $("projectEntry").onclick = () => void openProject();
$("projectForm").onsubmit = (event) => { event.preventDefault(); void chooseProject($("projectPath").value.trim()); };
window.hoopChooseProject = (projectPath) => void chooseProject(projectPath);
$("nativePicker").onclick = () => window.webkit?.messageHandlers?.projectPicker?.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit?.messageHandlers?.quit?.postMessage({});
$("startObserver").onclick = () => system.project.needsSelection ? void openProject() : config?.mode === "model" && config.hasApiKey ? void toggleObserver(true) : void openModel(true);
$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("analyzerEntry").onclick = $("connectModel").onclick = $("setupModel").onclick = () => void openModel();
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
  } catch (e) { toast(e.message); }
  finally { $("retryCheck").disabled = false; }
};

// Drift Hardware Keycaps
$("keyPullBack").onclick = () => { flashKey($("keyPullBack")); void submitDecision({ action: "stay" }); };
$("keyCompare").onclick = () => { flashKey($("keyCompare")); toggleCompareOrSubmit(); };
$("keyInstruct").onclick = () => { flashKey($("keyInstruct")); enterSteerInput(); };
$("driftDismissBtn").onclick = () => void submitDecision({ action: "ignore" });
$("keyCancelSteer").onclick = () => { flashKey($("keyCancelSteer")); exitSteerInput(); };
$("steerForm").onsubmit = (event) => {
  event.preventDefault();
  flashKey($("keySubmitSteer"));
  const note = $("steerInput").value.trim();
  if (!note) { exitSteerInput(); return; }
  void submitDecision({ action: "stay", note });
};
$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);
$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try { await loadSessions(); panel("sessionsPanel"); } catch (e) { toast(e.message); }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

// Keyboard Shortcuts (1 / 2 / 3 / Enter / Escape)
document.addEventListener("keydown", (event) => {
  const mode = $("companion").dataset.mode;
  const tag = event.target?.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }

  if (event.key === "Escape") {
    if (mode === "drift-input") {
      event.preventDefault();
      flashKey($("keyCancelSteer"));
      exitSteerInput();
      return;
    }
    if (mode === "compare") {
      event.preventDefault();
      compareOpen = false;
      render();
      return;
    }
    if (activePanel) { backPanel(); return; }
    if (expanded) { expanded = false; render(); return; }
    return;
  }

  if (isTyping) return;

  if (mode === "drift" || mode === "compare") {
    if (event.key === "1") {
      event.preventDefault();
      flashKey($("keyPullBack"));
      void submitDecision({ action: "stay" });
    } else if (event.key === "2") {
      event.preventDefault();
      flashKey($("keyCompare"));
      toggleCompareOrSubmit();
    } else if (event.key === "3") {
      event.preventDefault();
      flashKey($("keyInstruct"));
      enterSteerInput();
    }
  }
});

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

async function boot() {
  if (demoMode) {
    const fixture = buildDemoFixtures(demoMode);
    state = fixture.state;
    system = fixture.system;
    config = fixture.config;
    connected = true;
    lastAttention = state.pendingDecision?.id || "";
    steerInputOpen = demoMode === "drift-input";
    compareOpen = demoMode === "compare";
    if (demoMode === "settings") activePanel = "settingsPanel";
    renderSystem();
    if (steerInputOpen) $("steerInput").focus();
    return;
  }

  if (location.protocol === "file:") {
    text("idleAngle", "--");
    text("idleStatusText", "请运行 npm start");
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
    source.onerror = () => { connected = false; render(); };
    setInterval(() => void loadSystem().catch(() => { connected = false; render(); }), 3000);
  } catch {
    text("idleAngle", "--");
    text("idleStatusText", "服务未连接");
    $("statusButton").onclick = () => {
      $("statusButton").onclick = () => { expanded = !expanded; panel(); };
      void boot();
    };
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") { expanded = true; panel(); }
};

boot();
