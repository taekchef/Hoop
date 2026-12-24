import { companionStatus, HUD_SPECS, resolveHudMode } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let inputMode = false;
let compareMode = false;
let resolvedFlash = false;
let resolvedFlashTimer;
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

/* ============================================================================
   Demo / Preview Mode (query param ?demo=idle|thinking|drift|drift-input|resolved|compare)
   Keeps production live API/SSE completely untouched when ?demo is absent.
   ============================================================================ */
const params = new URLSearchParams(location.search);
const demoParam = params.get("demo");
let demoMode = Boolean(demoParam);

function buildDemoFixtures(mode) {
  const now = new Date().toISOString();
  const baseState = {
    project: { root: "/workspace/hoop-demo", name: "Hoop" },
    session: { id: "demo-session", title: "重构悬浮光学 HUD 渲染管线", host: "codex" },
    mission: { raw: "保持原生轻量化实现，不要引入重型 UI 框架或多余状态管理层", summary: "保持原生轻量化实现，不引入重型框架" },
    observation: { source: "codex-local", activity: "running", lastEventAt: now, checkingUntil: 0, queued: false, sleeping: false, error: "", evidence: [] },
    trajectory: { summary: "保持原生 SVG 与轻量模块化脚本", updatedAt: now },
    alignment: { score: 0.94, reasons: [] },
    status: "aligned",
    muted: false,
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };
  const baseSystem = {
    project: { name: "Hoop", path: "/workspace/hoop-demo", needsSelection: false },
    session: baseState.session,
    selection: { automatic: true, pending: 0 },
    usage: { requests: 12, completed: 12, failed: 0, inputTokens: 8420, outputTokens: 1260 },
    observer: { enabled: true, available: true, sessions: 2, error: "" }
  };
  const baseConfig = { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", hasApiKey: true, keyStorage: "keychain" };

  if (mode === "thinking") {
    baseState.observation.checkingUntil = Date.now() + 60_000;
  } else if (mode === "drift" || mode === "drift-input" || mode === "compare") {
    baseState.status = "drift";
    baseSystem.selection.pending = 1;
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      humanDirection: "保持零依赖原生实现，仅用轻量 SVG 与 CSS 物理插值，不要引入前端框架。",
      agentDirection: "准备安装 React + Framer Motion 并新建独立构建管线来渲染悬浮胶囊组件。",
      why: "准备引入 React 与独立构建管线，偏离你要求的零依赖原生实现",
      reasons: ["准备引入 React 与独立构建管线，偏离你要求的零依赖原生实现"]
    };
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-resp-1",
      decisionId: "demo-drift-1",
      action: "stay",
      guidance: "请按原要求继续：保持零依赖原生实现，不要引入 React 与独立构建管线。",
      delivery: "received",
      at: new Date(Date.now() + 1000).toISOString()
    };
  }
  return { state: baseState, system: baseSystem, config: baseConfig };
}

/* ============================================================================
   Living SVG Magnetic Field & Tension Physics Animation Loop
   ============================================================================ */
let currentArcVisual = "idle";
let rafId = 0;

function updateArcColors(visualState) {
  const rightBody = $("arcRightBody");
  const rightRim = $("arcRightRim");
  const leftBody = document.querySelector(".arc-left-body");
  if (!rightBody || !leftBody) return;

  if (visualState === "resolved") {
    leftBody.setAttribute("fill", "url(#gradResolvedRing)");
    rightBody.setAttribute("fill", "url(#gradResolvedRing)");
    if (rightRim) rightRim.setAttribute("stroke", "#CCFBF1");
  } else if (visualState === "drift") {
    leftBody.setAttribute("fill", "url(#gradTitanium)");
    rightBody.setAttribute("fill", "url(#gradDriftArc)");
    if (rightRim) rightRim.setAttribute("stroke", "#FFE0A3");
  } else if (visualState === "thinking") {
    leftBody.setAttribute("fill", "url(#gradTitanium)");
    rightBody.setAttribute("fill", "url(#gradThinkingArc)");
    if (rightRim) rightRim.setAttribute("stroke", "#DDD6FE");
  } else {
    leftBody.setAttribute("fill", "url(#gradTitanium)");
    rightBody.setAttribute("fill", "url(#gradTitaniumRight)");
    if (rightRim) rightRim.setAttribute("stroke", "#FFFFFF");
  }
}

function animateMagneticField(now) {
  const t = now * 0.001;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  if (!reduced) {
    if (currentArcVisual === "thinking") {
      // Multi-layer sinusoidal phase-resonance optical filaments
      const p1 = Math.sin(t * 4.2) * 5.2;
      const p2 = Math.cos(t * 3.5 + 0.8) * 4.4;
      const p3 = Math.sin(t * 5.6 + 1.6) * 2.8;
      $("thinkWave1")?.setAttribute("d", `M 19 24 C 24 ${24 - p1}, 28 ${24 + p1}, 32 24 C 36 ${24 - p1}, 40 ${24 + p1}, 45 24`);
      $("thinkWave2")?.setAttribute("d", `M 19 24 C 24 ${24 + p2}, 28 ${24 - p2}, 32 24 C 36 ${24 + p2}, 40 ${24 - p2}, 45 24`);
      $("thinkWave3")?.setAttribute("d", `M 20 24 C 25 ${24 - p3}, 29 ${24 + p3}, 32 24 C 35 ${24 - p3}, 39 ${24 + p3}, 44 24`);
    } else if (currentArcVisual === "drift") {
      // High-tension quivering fracture beam micro-vibration
      const jitterY = Math.sin(t * 34) * 0.65 + Math.cos(t * 51) * 0.35;
      const shearBend = Math.sin(t * 17) * 0.7;
      $("driftBeamGlow")?.setAttribute("d", `M 13.5 24 Q 32 ${24 + jitterY} 50.5 24`);
      $("driftBeamCore")?.setAttribute("d", `M 13.5 24 Q 32 ${24 + jitterY * 0.8} 50.5 24`);
      $("driftShearTop")?.setAttribute("d", `M 15 16.5 Q 32 ${22.4 + shearBend} 49 17.5`);
      $("driftShearBot")?.setAttribute("d", `M 15 31.5 Q 32 ${25.6 - shearBend} 49 30.5`);
    }
  }
  rafId = requestAnimationFrame(animateMagneticField);
}

/* ============================================================================
   API & Feedback Helpers
   ============================================================================ */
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

function triggerResolvedFlash() {
  resolvedFlash = true;
  clearTimeout(resolvedFlashTimer);
  resolvedFlashTimer = setTimeout(() => {
    resolvedFlash = false;
    render();
  }, 2400);
}

function sizeNative(hud) {
  if (!hud) return;
  const companion = $("companion");
  let width = hud.spec.width;
  let height = hud.spec.height;
  const radius = hud.spec.radius;

  if (hud.mode === "compare") {
    height = Math.min(460, 92 + ($("compareDrawer")?.scrollHeight || 168));
  } else if (hud.mode === "panel" || hud.mode === "setup" || hud.mode === "expanded") {
    const content = activePanel ? $(activePanel) : $("mainView");
    height = Math.min(640, 56 + (content?.scrollHeight || 220));
  }

  const compact = ["idle", "thinking", "drift", "drift-input", "resolved"].includes(hud.mode);
  companion.dataset.compact = String(compact);

  const signature = `${width}:${height}:${radius}`;
  if (signature !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height, radius });
    lastNativeSize = signature;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) { inputMode = false; compareMode = false; }
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("settingsButton")?.setAttribute("aria-expanded", String(name === "settingsPanel"));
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

/* ============================================================================
   Core Render Loop (Synchronized 5-State HUD + Secondary Panels)
   ============================================================================ */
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

  if (attention && pending.id !== lastAttention) {
    lastAttention = pending.id;
    expanded = false;
    inputMode = false;
    compareMode = false;
    resolvedFlash = false;
  }
  if (!attention) {
    inputMode = false;
    compareMode = false;
  }

  const receipt = status.receipt;
  if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  const setupVisible = !observing && !hasTask;
  const hud = resolveHudMode(status, {
    activePanel,
    expanded,
    inputMode,
    compareMode,
    setupVisible,
    resolvedFlash
  });

  const companion = $("companion");
  companion.dataset.hud = hud.mode;
  companion.dataset.state = status.ring;

  // Map HUD mode to living SVG visual state
  const arcVisual =
    hud.mode === "drift" || hud.mode === "drift-input" || hud.mode === "compare" ? "drift"
      : hud.mode === "thinking" ? "thinking"
      : hud.mode === "resolved" ? "resolved"
      : attention ? "drift"
      : status.ring === "listening" ? "thinking"
      : status.ring === "resolved" ? "resolved"
      : "idle";

  currentArcVisual = arcVisual;
  $("magneticArc").dataset.state = arcVisual;
  updateArcColors(arcVisual);

  // Toggle primary HUD subviews cleanly
  const isExpandedSurface = ["setup", "panel", "expanded"].includes(hud.mode);
  $("hudThinking").hidden = hud.mode !== "thinking";
  $("hudResolved").hidden = hud.mode !== "resolved";
  $("hudDrift").hidden = hud.mode !== "drift" && hud.mode !== "compare";
  $("hudInputForm").hidden = hud.mode !== "drift-input";
  $("hudExpandedBar").hidden = !isExpandedSurface;
  $("compareDrawer").hidden = hud.mode !== "compare";
  $("mainView").hidden = Boolean(activePanel) || !["setup", "expanded"].includes(hud.mode);

  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").setAttribute("aria-expanded", String(isExpandedSurface || hud.mode === "compare"));
  $("btnCompare")?.setAttribute("aria-expanded", String(hud.mode === "compare"));
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Drift hero copy
  if (attention && pending) {
    text("driftEyebrow", pending.kind === "fork" ? "方向分叉" : "偏航拉裂");
    const summary = pending.reasons?.[0] || pending.why || "助手的当前方案与你的要求存在方向偏差";
    text("driftSummary", summary);
    text("difference", summary);
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
  }

  // Secondary surfaces copy
  text("statusTitle", hasTask ? taskName : "Hoop");
  text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : system.project.name + " · Codex");
  $("setupView").hidden = !setupVisible;
  $("taskView").hidden = setupVisible;
  text("setupProject", system.project.needsSelection ? "选择项目" : system.project.name);
  text("setupModelSummary", modeled ? config.model : "连接模型");
  text("startObserver", !system.observer.available ? "请先在 Codex 中开始一个任务" : system.project.needsSelection ? "选择工作项目" : modeled ? "开始观察此项目" : "连接模型并开始");
  text("taskHost", system.project.name + " · " + hostName(state.session.host));
  text("sessionsButton", system.selection?.pending ? "观察任务 · " + system.selection.pending + " 条提醒" : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = Boolean(receipt);
  $("statusDetail").hidden = Boolean(receipt);
  $("connectModel").hidden = !observing || modeled || attention;
  $("retryCheck").hidden = !observing || state.muted || !modeled || !independent || status.ring !== "unknown" || !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;
  text("quickPause", observing ? "暂停观察" : "继续观察");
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
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = demoMode ? [{ name: "Hoop", path: "/workspace/hoop-demo" }] : await api("/api/projects");
    $("recentProjects").replaceChildren();
    for (const project of projects) {
      const button = document.createElement("button"); button.className = "project-choice"; button.type = "button";
      const title = document.createElement("strong"); title.textContent = project.name;
      const detail = document.createElement("small"); detail.textContent = project.path;
      button.append(title, detail); button.onclick = () => void chooseProject(project.path);
      $("recentProjects").append(button);
    }
    if (!projects.length) {
      $("recentProjects").textContent = "还没有找到项目。选择你准备交给 Codex 的文件夹。";
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
    render();
  } catch (e) { text("recentProjects", e.message); }
}

async function toggleObserver(enabled) {
  if (demoMode) { system.observer.enabled = enabled; renderSystem(); panel(); return; }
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

function prepareDecision(action, customNote = "") {
  if (busy || !state?.pendingDecision) return;
  void submitDecision({
    action,
    note: customNote,
    session: state.session.id,
    decision: state.pendingDecision.id,
    manual: action !== "ignore" && state.observation.source === "codex-local"
  });
}

async function copyGuidance(value) {
  try {
    if (window.webkit?.messageHandlers?.clipboard) await window.webkit.messageHandlers.clipboard.postMessage(value);
    else await navigator.clipboard.writeText(value);
    toast("已复制纠正指令，粘贴到原任务即可生效。");
  } catch {
    toast("未能访问剪贴板，点击胶囊可展开复制。");
  }
}

async function submitDecision(target) {
  if (busy) return;
  busy = true;
  render();
  try {
    if (demoMode) {
      state.pendingDecision = null;
      state.status = "resolved";
      state.lastDecision = {
        id: "demo-done-" + Date.now(),
        decisionId: target.decision,
        action: target.action,
        guidance: target.note || "请按原要求继续执行。",
        delivery: "received",
        at: new Date(Date.now() + 1000).toISOString()
      };
      inputMode = false;
      compareMode = false;
      expanded = false;
      triggerResolvedFlash();
      render();
      return;
    }
    const payload = await api("/api/decision", {
      action: target.action,
      note: target.note || undefined,
      session_id: target.session,
      decision_id: target.decision
    });
    state = payload.state;
    if (target.manual && payload.result?.guidance) await copyGuidance(payload.result.guidance);
    inputMode = false;
    compareMode = false;
    expanded = false;
    if (target.action !== "ignore") triggerResolvedFlash();
    panel();
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    busy = false;
    render();
  }
}

function enterInputMode() {
  if (!state?.pendingDecision) return;
  inputMode = true;
  compareMode = false;
  expanded = false;
  activePanel = "";
  render();
  requestAnimationFrame(() => {
    const input = $("steerInput");
    if (input) { input.value = ""; input.focus(); }
  });
}

function toggleCompareMode() {
  if (!state?.pendingDecision) return;
  compareMode = !compareMode;
  inputMode = false;
  render();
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
    const p = document.createElement("p"); p.className = "field-note";
    p.textContent = query ? "没有匹配的任务。" : "在这个项目中开始 Codex 任务后，会自动出现在这里。";
    list.append(p);
  }
  for (const item of items) {
    const row = document.createElement("div"); row.className = "session-item";
    const button = document.createElement("button"); button.className = "session-open"; button.type = "button";
    const title = document.createElement("strong"); title.textContent = item.title;
    const small = document.createElement("small");
    const activity = !item.observing || !system.observer.enabled ? "已暂停" : item.pending ? "有一条提醒" : item.activity === "running" ? "正在工作" : item.activity === "idle" ? "等待新消息" : "最近无更新";
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)].filter(Boolean).join(" · ");
    button.append(title, small);
    button.setAttribute("aria-pressed", String(item.selected));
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
    row.append(button, toggle);
    list.append(row);
  }
  render();
}

async function loadSessions() {
  if (demoMode) {
    sessions = [{ id: "demo-session", title: "重构悬浮光学 HUD 渲染管线", host: "codex", updatedAt: new Date().toISOString(), pending: Boolean(state.pendingDecision), selected: true, observing: true, activity: "running" }];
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
  try {
    state = await api("/api/session", { session_id: id });
    system = await api("/api/system");
    expanded = true;
    panel();
    render();
  } catch (e) { toast(e.message); }
}

/* ============================================================================
   Pointer Drag-to-Move (Browser Floating Overlay; macOS uses native drag)
   ============================================================================ */
let dragOffset = { x: 0, y: 0 };
let dragging = false;
let dragMoved = false;
let dragStart = { x: 0, y: 0 };

function setupDrag() {
  if (document.documentElement.classList.contains("native-glass")) return;
  const companion = $("companion");
  companion.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("input, textarea, select, a, .drift-actions button, .keycap-enter, .panel, .main-view, .compare-drawer")) return;
    dragging = true;
    dragMoved = false;
    dragStart = { x: e.clientX - dragOffset.x, y: e.clientY - dragOffset.y };
    companion.setPointerCapture?.(e.pointerId);
  });
  companion.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const nextX = e.clientX - dragStart.x;
    const nextY = e.clientY - dragStart.y;
    if (Math.hypot(nextX - dragOffset.x, nextY - dragOffset.y) > 4) dragMoved = true;
    if (dragMoved) {
      dragOffset = { x: nextX, y: nextY };
      companion.style.transform = `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`;
    }
  });
  const endDrag = () => { dragging = false; };
  companion.addEventListener("pointerup", endDrag);
  companion.addEventListener("pointercancel", endDrag);
}

/* ============================================================================
   Event Bindings & Keyboard Shortcuts (1 / 2 / 3 / Enter / Esc)
   ============================================================================ */
$("statusButton").onclick = () => {
  if (dragMoved) { dragMoved = false; return; }
  if (state?.pendingDecision) {
    if (inputMode) { inputMode = false; render(); return; }
    toggleCompareMode();
    return;
  }
  expanded = !expanded;
  panel();
};

$("statusButton").oncontextmenu = (e) => {
  e.preventDefault();
  if (system) { panel("settingsPanel"); void loadSystem().catch((err) => toast(err.message)); }
};

$("collapseButton").onclick = () => { expanded = false; panel(); };
$("settingsButton").onclick = $("driftSettingsBtn").onclick = () => {
  if (system) { panel("settingsPanel"); void loadSystem().catch((e) => toast(e.message)); }
};
$("btnCompare").onclick = () => toggleCompareMode();
$("closeCompare").onclick = () => { compareMode = false; render(); };
$("btnSay").onclick = () => enterInputMode();

$("hudInputForm").onsubmit = (event) => {
  event.preventDefault();
  const value = $("steerInput").value.trim();
  if (!value) { $("steerInput").focus(); return; }
  prepareDecision("stay", value);
};

document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });
$("chooseProject").onclick = $("projectEntry").onclick = openProject;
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
  render();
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
document.querySelectorAll("[data-decision]").forEach((b) => { b.onclick = () => prepareDecision(b.dataset.decision); });
$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);
$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try { await loadSessions(); panel("sessionsPanel"); } catch (e) { toast(e.message); }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }

  const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);

  if (event.key === "Escape") {
    if (inputMode) { inputMode = false; render(); return; }
    if (compareMode) { compareMode = false; render(); return; }
    if (activePanel) { backPanel(); return; }
    if (expanded) { expanded = false; panel(); return; }
    return;
  }

  // Hotkeys 1 (拉回), 2 (对比), 3 (说一句) when drift/compare is active and not typing
  if (!inField && !activePanel && state?.pendingDecision && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (event.key === "1") { event.preventDefault(); prepareDecision("stay"); return; }
    if (event.key === "2") { event.preventDefault(); toggleCompareMode(); return; }
    if (event.key === "3") { event.preventDefault(); enterInputMode(); return; }
  }
});

document.addEventListener("toggle", () => render(), true);
window.addEventListener("resize", () => render());

// Programmatic state preview hook for deterministic testing & screenshots
window.hoopSetDemoState = (mode) => {
  demoMode = true;
  const fixture = buildDemoFixtures(mode);
  state = fixture.state;
  system = fixture.system;
  config = fixture.config;
  connected = true;
  activePanel = "";
  expanded = false;
  resolvedFlash = mode === "resolved";
  inputMode = mode === "drift-input";
  compareMode = mode === "compare";
  lastAttention = state.pendingDecision ? state.pendingDecision.id : "";
  renderSystem();
  if (inputMode) {
    const input = $("steerInput");
    if (input) input.focus();
  }
};

async function boot() {
  setupDrag();
  if (!rafId) rafId = requestAnimationFrame(animateMagneticField);

  if (demoMode) {
    window.hoopSetDemoState(demoParam);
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
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") { expanded = true; panel(); }
};

boot();
