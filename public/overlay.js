import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
const params = new URLSearchParams(location.search);
const demoMode = params.get("demo") || "";
const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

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
let currentHudMode = "idle";
let resolvedUntil = 0;

const panelHistory = [];
const changingSessions = new Set();
const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

/* =========================================================
   Harmonic Dual-Sine SVG Wave Engine (28x16px)
   ========================================================= */
const WAVE_PRESETS = {
  idle:          { ampA: 2.8, ampB: 2.2, freqA: 1.15, freqB: 1.45, speedA: 1.15, speedB: -0.95, spread: 0.0,  phaseB: 1.2 },
  checking:      { ampA: 4.3, ampB: 3.4, freqA: 1.65, freqB: 2.05, speedA: 2.85, speedB: -2.35, spread: 0.2,  phaseB: 0.9 },
  setup:         { ampA: 1.1, ampB: 0.8, freqA: 0.95, freqB: 1.15, speedA: 0.55, speedB: -0.45, spread: 0.0,  phaseB: 1.6 },
  drift:         { ampA: 3.2, ampB: 3.2, freqA: 1.45, freqB: 1.55, speedA: 2.1,  speedB: 1.6,   spread: 2.35, phaseB: 2.4 },
  "drift-input": { ampA: 3.1, ampB: 0.0, freqA: 1.5,  freqB: 1.0,  speedA: 1.9,  speedB: 0.0,   spread: 0.0,  phaseB: 0.0 },
  resolved:      { ampA: 0.55, ampB: 0.35, freqA: 0.85, freqB: 1.0, speedA: 0.6, speedB: -0.5,  spread: 0.0,  phaseB: 1.1 },
  paused:        { ampA: 0.6, ampB: 0.4, freqA: 0.9,  freqB: 1.0,  speedA: 0.25, speedB: -0.2,  spread: 0.0,  phaseB: 1.4 },
  unknown:       { ampA: 1.4, ampB: 1.0, freqA: 1.1,  freqB: 1.3,  speedA: 0.7,  speedB: -0.6,  spread: 0.5,  phaseB: 1.8 }
};

const waveState = {
  target: "idle",
  current: { ...WAVE_PRESETS.idle },
  phaseA: 0.4,
  phaseB: 1.6,
  lastTime: 0,
  rafId: 0
};

function buildSinePath(amp, freq, phase, yOffset = 0) {
  const steps = 18;
  const xStart = 1;
  const xEnd = 27;
  const width = xEnd - xStart;
  const midY = 8 + yOffset;
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = xStart + t * width;
    // Taper smoothly at both ends so the ribbon floats delicately inside 28x16
    const envelope = Math.sin(t * Math.PI);
    const y = midY + Math.sin(t * Math.PI * 2 * freq + phase) * amp * (0.25 + 0.75 * envelope);
    d += (i === 0 ? "M " : " L ") + x.toFixed(2) + " " + y.toFixed(2);
  }
  return d;
}

function renderWavePaths(presetName, phaseA, phaseB, paramsObj) {
  const p = paramsObj || WAVE_PRESETS[presetName] || WAVE_PRESETS.idle;
  const pathA = buildSinePath(p.ampA, p.freqA, phaseA, -p.spread * 0.5);
  const pathB = buildSinePath(p.ampB, p.freqB, phaseB + p.phaseB, p.spread * 0.5);

  const mainSvg = $("harmonicWave");
  if (mainSvg) {
    mainSvg.dataset.wave = presetName;
    const primary = mainSvg.querySelector(".wave-primary");
    const secondary = mainSvg.querySelector(".wave-secondary");
    if (primary) primary.setAttribute("d", pathA);
    if (secondary) secondary.setAttribute("d", pathB);
  }

  const driftSvg = $("driftWave");
  if (driftSvg && !($("driftCard").hidden)) {
    const dp = WAVE_PRESETS.drift;
    driftSvg.querySelector(".wave-primary")?.setAttribute("d", buildSinePath(dp.ampA, dp.freqA, phaseA, -dp.spread * 0.55));
    driftSvg.querySelector(".wave-secondary")?.setAttribute("d", buildSinePath(dp.ampB, dp.freqB, phaseB + dp.phaseB, dp.spread * 0.55));
  }

  const inputSvg = $("inputWave");
  if (inputSvg && !($("driftInputBar").hidden)) {
    const ip = WAVE_PRESETS["drift-input"];
    inputSvg.querySelector(".wave-primary")?.setAttribute("d", buildSinePath(ip.ampA, ip.freqA, phaseA, 0));
  }
}

function tickWave(now) {
  if (reducedMotionQuery?.matches) {
    waveState.rafId = 0;
    renderWavePaths(waveState.target, 0.55, 1.35, WAVE_PRESETS[waveState.target]);
    return;
  }
  const dt = waveState.lastTime ? Math.min(0.05, (now - waveState.lastTime) / 1000) : 0.016;
  waveState.lastTime = now;

  const target = WAVE_PRESETS[waveState.target] || WAVE_PRESETS.idle;
  const lerp = Math.min(1, dt * 6);
  for (const key of Object.keys(target)) {
    waveState.current[key] += (target[key] - waveState.current[key]) * lerp;
  }

  waveState.phaseA += waveState.current.speedA * dt;
  waveState.phaseB += waveState.current.speedB * dt;

  renderWavePaths(waveState.target, waveState.phaseA, waveState.phaseB, waveState.current);
  waveState.rafId = requestAnimationFrame(tickWave);
}

function setWaveMode(mode) {
  waveState.target = WAVE_PRESETS[mode] ? mode : "idle";
  if (reducedMotionQuery?.matches) {
    renderWavePaths(waveState.target, 0.55, 1.35, WAVE_PRESETS[waveState.target]);
    return;
  }
  if (!waveState.rafId) {
    waveState.lastTime = 0;
    waveState.rafId = requestAnimationFrame(tickWave);
  }
}

reducedMotionQuery?.addEventListener?.("change", () => setWaveMode(waveState.target));

/* =========================================================
   HUD Sizing & Native macOS Bridge Sync
   ========================================================= */
const HUD_GEOMETRY = {
  idle:          { width: 184, height: 38, radius: 19 },
  checking:      { width: 196, height: 38, radius: 19 },
  setup:         { width: 264, height: 40, radius: 20 },
  resolved:      { width: 204, height: 38, radius: 19 },
  drift:         { width: 428, height: 152, radius: 22 },
  "drift-input": { width: 428, height: 52, radius: 18 }
};

function sizeNative() {
  const hud = $("companion").dataset.hud || "idle";
  const compact = !activePanel && !expanded && hud !== "drift" && hud !== "drift-input";
  $("companion").dataset.compact = String(compact);

  let width;
  let height;
  let radius;

  if (activePanel || expanded) {
    const content = activePanel ? $(activePanel) : $("mainView");
    width = 384;
    height = Math.min(660, 54 + (content?.scrollHeight || 240));
    radius = 22;
  } else {
    const geo = HUD_GEOMETRY[hud] || HUD_GEOMETRY.idle;
    width = geo.width;
    height = geo.height;
    radius = geo.radius;
  }

  const signature = `${width}:${height}:${radius}`;
  if (signature !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height, radius });
    lastNativeSize = signature;
  }
}

/* =========================================================
   API & Toast Helpers
   ========================================================= */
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

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) {
    driftInputOpen = false;
    currentHudMode = "panel";
  } else if (state && system) {
    const status = companionStatus(state, system, config, connected);
    currentHudMode = resolveHudMode(status, system.observer.enabled, Boolean(state.mission.raw));
  }
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("mainView").hidden = Boolean(name) || !expanded;
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  renderHudSurface();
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

/* =========================================================
   HUD Mode Resolution & Surface Rendering
   ========================================================= */
function resolveHudMode(status, observing, hasTask) {
  if (activePanel) return "panel";
  if (expanded) return "expanded";
  const attention = ["fork", "drift"].includes(status.ring);
  if (attention) return driftInputOpen ? "drift-input" : "drift";
  if (system.project.needsSelection || (!observing && !hasTask)) return "setup";
  if (status.ring === "listening") return "checking";
  if (status.ring === "resolved" || Date.now() < resolvedUntil) return "resolved";
  return "idle";
}

function renderHudSurface() {
  const hud = currentHudMode;
  const companion = $("companion");
  companion.dataset.hud = hud;

  const isDrift = hud === "drift";
  const isDriftInput = hud === "drift-input";
  const isSetup = hud === "setup";

  $("hudPill").hidden = isDrift || isDriftInput;
  $("driftCard").hidden = !isDrift;
  $("driftInputBar").hidden = !isDriftInput;
  $("setupActionBtn").hidden = !isSetup;
  $("settingsButton").hidden = isSetup;
  $("contextLabel").hidden = hud !== "expanded" && hud !== "panel";
  $("mainView").hidden = Boolean(activePanel) || !expanded;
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
    driftInputOpen = false;
    if (!activePanel) expanded = false;
  }

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  currentHudMode = resolveHudMode(status, observing, hasTask);
  $("companion").dataset.state = status.ring;
  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Compact HUD pill copy & wave mode
  let pillCopy = "方向一致";
  let waveMode = "idle";
  if (currentHudMode === "setup") {
    pillCopy = system.project.needsSelection ? "选择项目开始观察" : "连接模型开始观察";
    text("setupActionBtn", system.project.needsSelection ? "选项目" : "连模型");
    waveMode = "setup";
  } else if (currentHudMode === "checking") {
    pillCopy = "正在观察…";
    waveMode = "checking";
  } else if (currentHudMode === "resolved") {
    pillCopy = "已回到原方向";
    waveMode = "resolved";
  } else if (currentHudMode === "drift") {
    waveMode = "drift";
  } else if (currentHudMode === "drift-input") {
    waveMode = "drift-input";
  } else if (status.ring === "aligned") {
    pillCopy = "方向一致";
    waveMode = "idle";
  } else if (status.ring === "paused") {
    pillCopy = "已暂停观察";
    waveMode = "paused";
  } else if (status.ring === "unknown") {
    pillCopy = status.compact || "未检查";
    waveMode = "unknown";
  } else if (status.ring === "awaiting") {
    pillCopy = status.compact || "待粘贴纠正";
    waveMode = "resolved";
  } else {
    pillCopy = hasTask ? "方向一致" : (status.compact || "等待任务");
    waveMode = "idle";
  }

  if (currentHudMode === "expanded" || currentHudMode === "panel") {
    text("hudLabel", hasTask ? taskName : "Hoop");
    text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : system.project.name + " · Codex");
  } else {
    text("hudLabel", pillCopy);
    text("contextLabel", "");
  }

  // Drift intervention card content
  if (attention && pending) {
    text("driftEyebrow", pending.kind === "fork" ? "方向分叉" : "方向偏移");
    text("driftTitle", pending.reasons?.[0] || pending.title || "检测到方向偏移");
    const rationale = pending.why && pending.why !== pending.reasons?.[0]
      ? pending.why
      : (pending.humanDirection && pending.agentDirection
        ? `原要求：${pending.humanDirection} · 当前：${pending.agentDirection}`
        : pending.agentDirection || "助手当前方案与你的原始要求存在差异。");
    text("driftRationale", rationale);

    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
  }

  // Expanded drawer content (preserved contracts)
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
  $("statusButton").setAttribute("aria-expanded", String(expanded));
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
  $("driftSpeakBtn").disabled = busy || !connected;
  $("driftInputSend").disabled = busy || !connected;

  renderHudSurface();
  setWaveMode(waveMode);
  sizeNative();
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

function renderUsage() {
  const usage = system.usage || {};
  if (usage.available === false) { text("usageDetails", usage.error); return; }
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`);
}

/* =========================================================
   Decision & Custom Input Handling
   ========================================================= */
function openDriftInput() {
  if (busy || !state?.pendingDecision) return;
  driftInputOpen = true;
  $("driftCustomInput").value = "";
  render();
  requestAnimationFrame(() => $("driftCustomInput").focus());
}

function closeDriftInput() {
  if (!driftInputOpen) return;
  driftInputOpen = false;
  render();
}

function prepareDecision(action, note = "") {
  if (busy || !state?.pendingDecision) return;
  if (demoMode) {
    state.pendingDecision = null;
    driftInputOpen = false;
    if (action === "ignore") {
      state.status = "aligned";
      state.alignment = { score: 0.94, reasons: [] };
      toast("已忽略这条提醒");
    } else {
      state.status = "resolved";
      const now = new Date().toISOString();
      state.trajectory.updatedAt = now;
      state.lastDecision = {
        id: "demo-res",
        action,
        guidance: note || (action === "compare" ? "请先比较两种方案的利弊再决定。" : "请保持原方向，不要引入额外依赖。"),
        delivery: "received",
        at: now
      };
      resolvedUntil = Date.now() + 6000;
      toast(note ? "已发送你的想法，回到原方向。" : action === "compare" ? "已请求方案对比。" : "已拉回原方向。");
    }
    render();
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
    if (target.manual) await copyGuidance(payload.result.guidance);
    if (target.action !== "ignore") resolvedUntil = Date.now() + 5000;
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

/* =========================================================
   System, Project, Model & Session Operations
   ========================================================= */
async function loadSystem() {
  if (demoMode || changingProject) return;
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
  if (demoMode) { panel("analyzerPanel"); return; }
  try {
    config = await api("/api/analyzer");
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
    const mockProjects = [
      { name: "Hoop", path: "/Users/taek/Code/Hoop" },
      { name: "excerpt-notebook", path: "/Users/taek/Code/excerpt-notebook" }
    ];
    $("recentProjects").replaceChildren();
    for (const project of mockProjects) {
      const button = document.createElement("button");
      button.className = "project-choice";
      button.type = "button";
      const title = document.createElement("strong");
      title.textContent = project.name;
      const detail = document.createElement("small");
      detail.textContent = project.path;
      button.append(title, detail);
      button.onclick = () => {
        system.project = { name: project.name, path: project.path, needsSelection: false };
        system.observer.enabled = true;
        panel();
        renderSystem();
      };
      $("recentProjects").append(button);
    }
    sizeNative();
    return;
  }
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = await api("/api/projects");
    $("recentProjects").replaceChildren();
    for (const project of projects) {
      const button = document.createElement("button");
      button.className = "project-choice";
      button.type = "button";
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

async function chooseProject(path) {
  if (changingProject) return;
  if (path === system.project.path && !system.project.needsSelection) { backPanel(); return; }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = true; });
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
    $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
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
    button.className = "session-open";
    button.type = "button";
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
  if (demoMode) {
    sessions = [
      { id: "s1", title: "重构悬浮胶囊与谐波声浪交互", updatedAt: new Date().toISOString(), pending: false, selected: true, observing: true, activity: "running" },
      { id: "s2", title: "完善 macOS 原生窗口尺寸同步", updatedAt: new Date(Date.now() - 18 * 60000).toISOString(), pending: false, selected: false, observing: true, activity: "idle" }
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
  if (demoMode) { panel(); render(); return; }
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system");
    expanded = true;
    panel();
    render();
  } catch (e) { toast(e.message); }
}

/* =========================================================
   Event Wiring & Keyboard Shortcuts (1 / 2 / 3 / Enter / Esc)
   ========================================================= */
$("statusButton").onclick = () => {
  if (currentHudMode === "setup") {
    void (system.project.needsSelection ? openProject() : openModel(true));
    return;
  }
  expanded = !expanded;
  panel();
  render();
};
$("setupActionBtn").onclick = () => {
  void (system.project.needsSelection ? openProject() : openModel(true));
};
$("collapseButton").onclick = () => { expanded = false; panel(); render(); };
$("settingsButton").onclick = () => {
  if (!system) return;
  if (activePanel === "settingsPanel") { panel(); render(); return; }
  panel("settingsPanel");
  void loadSystem().catch((e) => toast(e.message));
};
document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });
$("chooseProject").onclick = $("projectEntry").onclick = () => void openProject();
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
  } catch (e) { toast(e.message); }
  finally { $("retryCheck").disabled = false; }
};
document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
$("driftSpeakBtn").onclick = () => openDriftInput();
$("driftInputCancel").onclick = () => closeDriftInput();
$("driftInputBar").onsubmit = (event) => {
  event.preventDefault();
  const note = $("driftCustomInput").value.trim();
  if (!note) {
    $("driftCustomInput").focus();
    return;
  }
  prepareDecision("stay", note);
};
$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);
$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try { await loadSessions(); panel("sessionsPanel"); } catch (e) { toast(e.message); }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;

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
      backPanel();
    } else if (expanded) {
      expanded = false;
      panel();
    } else if (currentHudMode === "drift") {
      prepareDecision("ignore");
      return;
    }
    render();
    return;
  }

  if (isTyping || activePanel || expanded) return;

  if (currentHudMode === "drift") {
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
  }
});

document.addEventListener("toggle", sizeNative, true);
window.addEventListener("resize", sizeNative);

/* =========================================================
   Demo Fixtures (Interactive Preview & Visual Verification)
   ========================================================= */
function buildDemoFixture(mode) {
  const now = new Date().toISOString();
  const baseSystem = {
    project: { name: "Hoop", path: "/Users/taek/Code/Hoop", needsSelection: false },
    selection: { automatic: true, pending: mode === "drift" || mode === "drift-input" ? 1 : 0 },
    usage: { available: true, requests: 14, completed: 14, failed: 0, inputTokens: 18420, outputTokens: 2180, unreported: 0 },
    observer: { available: true, enabled: true, sessions: 2, error: "" }
  };
  const baseConfig = { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", hasApiKey: true, keyStorage: "keychain" };
  const baseState = {
    project: { root: "/Users/taek/Code/Hoop" },
    session: { id: "demo-session", title: "重构悬浮胶囊与谐波声浪交互", host: "codex" },
    mission: { raw: "保持零外部依赖与轻量化浮标结构", summary: "保持零外部依赖与轻量化浮标结构" },
    observation: { source: "codex-local", lastEventAt: now, checkingUntil: 0, queued: false, sleeping: false, evidence: [{ role: "assistant" }], error: "" },
    trajectory: { summary: "保持零依赖实现", updatedAt: now },
    alignment: { score: 0.94, reasons: [] },
    status: "aligned",
    muted: false,
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };

  if (mode === "setup") {
    baseSystem.project.needsSelection = true;
    baseSystem.observer.enabled = false;
    baseState.mission = { raw: "", summary: "" };
    baseState.status = "dormant";
    baseState.alignment = { score: null, reasons: [] };
  } else if (mode === "checking") {
    baseState.observation.checkingUntil = Date.now() + 60_000;
  } else if (mode === "drift" || mode === "drift-input") {
    baseState.status = "drift";
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      title: "检测到方向偏移",
      humanDirection: "保持零外部依赖，仅用原生 Web 能力实现轻量化浮标",
      agentDirection: "引入 Redux Toolkit 与 Framer Motion 重构整个前端状态层",
      reasons: ["助手计划引入重量级状态库与动画框架"],
      why: "原定保持零外部依赖，当前回复计划安装 Redux Toolkit 重构。"
    };
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-resolved-1",
      action: "stay",
      guidance: "请按原要求继续：保持零外部依赖，仅用原生 Web 能力实现。",
      delivery: "received",
      at: new Date(Date.now() + 1000).toISOString()
    };
  } else if (mode === "paused") {
    baseSystem.observer.enabled = false;
  }

  return { state: baseState, system: baseSystem, config: baseConfig };
}

/* =========================================================
   Boot
   ========================================================= */
async function boot() {
  if (demoMode) {
    const fixture = buildDemoFixture(demoMode);
    state = fixture.state;
    system = fixture.system;
    config = fixture.config;
    connected = true;
    if (demoMode === "drift-input") {
      lastAttention = state.pendingDecision.id;
      driftInputOpen = true;
    }
    renderSystem();
    if (demoMode === "settings") panel("settingsPanel");
    if (demoMode === "drift-input") requestAnimationFrame(() => $("driftCustomInput").focus());
    return;
  }

  if (location.protocol === "file:") {
    text("hudLabel", "请通过 npm start 打开");
    setWaveMode("unknown");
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
    text("hudLabel", "服务未连接");
    setWaveMode("unknown");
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
