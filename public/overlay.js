import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

export const PILL_DIMENSIONS = Object.freeze({
  idle: { width: 128, height: 36, cornerRadius: 18 },
  setup: { width: 244, height: 38, cornerRadius: 19 },
  drift: { width: 540, height: 46, cornerRadius: 23 },
  input: { width: 460, height: 44, cornerRadius: 22 },
  resolved: { width: 192, height: 36, cornerRadius: 18 }
});

const DEMO_DRIFT = Object.freeze({
  id: "demo-drift-1",
  kind: "drift",
  summary: "新建独立导航",
  origin: "保留现有导航结构",
  why: "助手准备新增独立的侧边导航栏，与你原定“保留现有导航结构”的约束不一致。",
  humanDirection: "保留现有导航结构，只在当前详情页微调信息层级，不引入新导航体系。",
  agentDirection: "我将重构顶部布局，并新建独立的侧边导航栏与二级路由切换。"
});

let state;
let system;
let config;
let connected = false;
let activePanel = "";
let setupOpen = false;
let inputMode = false;
let compareOpen = false;
let pinRule = false;
let demoPhase = ""; // "" | "drift" | "resolved"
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

function compactPhrase(raw, fallback, maxLen = 22) {
  const clean = String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/[。！？.!?]+$/, "")
    .trim();
  if (!clean) return fallback;
  return clean.length > maxLen ? clean.slice(0, maxLen) + "…" : clean;
}

function currentMode(status, attention, receipt) {
  if (demoPhase === "drift") return inputMode ? "input" : "drift";
  if (demoPhase === "resolved") return "resolved";
  if (attention) return inputMode ? "input" : "drift";
  if (receipt && receipt.delivery !== "not-required") return "resolved";
  if (setupOpen) return "setup";
  return "idle";
}

function sizeNative(mode) {
  const pill = PILL_DIMENSIONS[mode] || PILL_DIMENSIONS.idle;
  let width = pill.width;
  let height = pill.height;
  let cornerRadius = pill.cornerRadius;

  if (activePanel) {
    const sheet = $(activePanel);
    width = Math.max(pill.width, 384);
    height = Math.min(640, pill.height + 10 + (sheet?.scrollHeight || 320));
    cornerRadius = 18;
  } else if (compareOpen && mode === "drift") {
    const sheet = $("compareDrawer");
    width = Math.max(pill.width, 540);
    height = Math.min(420, pill.height + 10 + (sheet?.scrollHeight || 190));
    cornerRadius = 18;
  }

  const signature = `${width}:${height}:${cornerRadius}`;
  if (signature !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height, cornerRadius });
    lastNativeSize = signature;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => {
    p.hidden = p.id !== name;
  });
  if (name) compareOpen = false;
  $("settingsButton")?.setAttribute("aria-expanded", String(name === "settingsPanel"));
  render();
  if (name) $(name)?.querySelector("button")?.focus();
}

function backPanel() {
  panel(panelHistory.pop() || "", false);
}

function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return minutes + " 分钟前更新";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function render() {
  if (!state || !system) return;
  const status = companionStatus(state, system, config, connected);
  const realAttention = ["fork", "drift"].includes(status.ring) && Boolean(state.pendingDecision);
  const receipt = status.receipt;

  if (realAttention && state.pendingDecision.id !== lastAttention) {
    lastAttention = state.pendingDecision.id;
    demoPhase = "";
    inputMode = false;
    compareOpen = false;
    setupOpen = false;
  }

  if (
    receipt?.delivery === "received" &&
    previousReceipt?.id === receipt.id &&
    previousReceipt.delivery !== "received" &&
    !activePanel
  ) {
    compareOpen = false;
    inputMode = false;
  }
  previousReceipt = receipt;

  const mode = currentMode(status, realAttention, receipt);
  const companion = $("companion");
  companion.dataset.mode = mode;
  companion.dataset.state = demoPhase === "drift" ? "drift" : demoPhase === "resolved" ? "resolved" : status.ring;

  // Toggle the 5 mutually exclusive single-row pill views
  $("idleView").hidden = mode !== "idle";
  $("setupView").hidden = mode !== "setup";
  $("driftView").hidden = mode !== "drift";
  $("inputView").hidden = mode !== "input";
  $("resolvedView").hidden = mode !== "resolved";

  // 1. IDLE label
  const projectLabel = system.project.needsSelection ? "选择项目" : system.project.name || "Hoop";
  text("idleLabel", projectLabel);

  // 3. DRIFT stream + Compare drawer
  const activeDrift = demoPhase === "drift"
    ? DEMO_DRIFT
    : realAttention
      ? {
          kind: state.pendingDecision.kind,
          summary: compactPhrase(state.pendingDecision.agentDirection || state.pendingDecision.reasons?.[0] || state.pendingDecision.why, "发现方向偏离", 18),
          origin: compactPhrase(state.pendingDecision.humanDirection || state.mission.summary, "原定方向", 16),
          why: state.pendingDecision.reasons?.[0] || state.pendingDecision.why || "检测到方案与原定方向存在分歧。",
          humanDirection: state.pendingDecision.humanDirection || state.mission.raw,
          agentDirection: state.pendingDecision.agentDirection || ""
        }
      : null;

  if (activeDrift) {
    text("driftTag", activeDrift.kind === "fork" ? "分叉" : "偏离");
    text("driftSummary", activeDrift.summary);
    text("driftOrigin", activeDrift.origin ? `← 原定：${activeDrift.origin}` : "");
    text("difference", activeDrift.why);
    text("humanDirection", activeDrift.humanDirection);
    text("agentDirection", activeDrift.agentDirection);
  }

  // Compare sheet visibility
  const showCompare = Boolean(compareOpen && mode === "drift" && activeDrift && !activePanel);
  $("compareDrawer").hidden = !showCompare;
  $("compareButton")?.setAttribute("aria-expanded", String(showCompare));

  // 4. DRIFT-INPUT pin state
  $("pinRuleButton")?.setAttribute("aria-pressed", String(pinRule));

  // 5. RESOLVED actions (Demo vs Real)
  if (mode === "resolved") {
    if (demoPhase === "resolved") {
      text("resolvedTitle", "已拉回");
      text("resolvedPrimaryAction", "重播");
      text("resolvedSecondaryAction", "退出");
    } else {
      const manual = receipt?.delivery === "manual";
      text("resolvedTitle", receipt?.delivery === "received" ? "已拉回" : "已发送");
      text("resolvedPrimaryAction", manual ? "复制" : "重播");
      text("resolvedSecondaryAction", "收起");
    }
  }

  // Settings auxiliary controls
  const observing = Boolean(system.observer.enabled);
  const independent = state.observation.source === "codex-local";
  const modeled = config?.mode === "model" && config?.hasApiKey;
  $("retryCheck").hidden = !observing || state.muted || !modeled || !independent || status.ring !== "unknown" || !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;

  document.querySelectorAll("[data-decision]").forEach((btn) => {
    btn.disabled = busy || (!demoPhase && !connected);
  });

  window.webkit?.messageHandlers?.status?.postMessage({
    title: demoPhase === "drift" ? "示例偏离" : status.compact,
    attention: mode === "drift" || mode === "input",
    observing
  });

  sizeNative(mode);
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error || (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停")
  );
  text(
    "tasksSummary",
    system.selection?.pending ? `${system.selection.pending} 条待处理提醒` : "识别任务、单独暂停或继续"
  );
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
  if (changingProject) return;
  const next = await api("/api/system");
  if (changingProject) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel();
    setupOpen = !next.observer.enabled && !state.mission.raw;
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
    render();
  } catch (e) {
    text("recentProjects", e.message);
  }
}

async function toggleObserver(enabled) {
  try {
    system.observer = await api("/api/observer", { enabled });
    setupOpen = !enabled && !state.mission.raw;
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
    } else {
      await navigator.clipboard.writeText(value);
    }
    toast("已复制纠正指令，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板，请手动复制。");
  }
}

async function handleDecision(action, note = "", retainRule = false) {
  if (demoPhase === "drift") {
    compareOpen = false;
    inputMode = false;
    if (action === "ignore") {
      demoPhase = "";
      setupOpen = false;
      render();
      return;
    }
    demoPhase = "resolved";
    $("steerInput").value = "";
    pinRule = false;
    render();
    return;
  }

  if (busy || !state?.pendingDecision) return;
  busy = true;
  render();
  try {
    const manual = action !== "ignore" && state.observation.source === "codex-local";
    const body = {
      action,
      session_id: state.session.id,
      decision_id: state.pendingDecision.id
    };
    if (note) body.note = note;
    if (retainRule) body.retain_rule = true;
    const payload = await api("/api/decision", body);
    state = payload.state;
    compareOpen = false;
    inputMode = false;
    pinRule = false;
    $("steerInput").value = "";
    if (manual) await copyGuidance(payload.result.guidance);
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
  const controls = [...$("analyzerPanel").querySelectorAll("button, input, select")];
  controls.forEach((c) => { c.disabled = true; });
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
    controls.forEach((c) => { c.disabled = false; });
  }
}

async function chooseProject(path) {
  if (changingProject) return;
  if (path === system.project.path && !system.project.needsSelection) {
    backPanel();
    return;
  }
  changingProject = true;
  $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = true; });
  try {
    await api("/api/project", { path });
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    lastAttention = "";
    setupOpen = false;
    demoPhase = "";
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
    button.type = "button";
    button.className = "session-open";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const small = document.createElement("small");
    const activity = !item.observing || !system.observer.enabled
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
  render();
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
    setupOpen = false;
    panel();
    render();
  } catch (e) {
    toast(e.message);
  }
}

// Pill interactions
$("idleView").onclick = () => {
  setupOpen = true;
  render();
};

$("setupCollapse").onclick = () => {
  setupOpen = false;
  panel();
  render();
};

$("demoButton").onclick = () => {
  demoPhase = "drift";
  inputMode = false;
  compareOpen = false;
  setupOpen = false;
  panel();
  render();
};

$("compareButton").onclick = () => {
  compareOpen = !compareOpen;
  render();
};

$("closeCompare").onclick = () => {
  compareOpen = false;
  render();
};

$("speakButton").onclick = () => {
  inputMode = true;
  compareOpen = false;
  render();
  $("steerInput").focus();
};

$("inputBack").onclick = () => {
  inputMode = false;
  render();
};

$("pinRuleButton").onclick = () => {
  pinRule = !pinRule;
  render();
};

$("inputView").onsubmit = (event) => {
  event.preventDefault();
  const note = $("steerInput").value.trim();
  void handleDecision("stay", note, pinRule);
};

$("resolvedPrimaryAction").onclick = () => {
  if (demoPhase === "resolved") {
    demoPhase = "drift";
    inputMode = false;
    compareOpen = false;
    render();
    return;
  }
  if (state?.lastDecision?.delivery === "manual" && state.lastDecision.guidance) {
    void copyGuidance(state.lastDecision.guidance);
  } else {
    demoPhase = "drift";
    render();
  }
};

$("resolvedSecondaryAction").onclick = () => {
  if (demoPhase === "resolved") {
    demoPhase = "";
    setupOpen = false;
    render();
    return;
  }
  setupOpen = false;
  compareOpen = false;
  inputMode = false;
  render();
};

document.querySelectorAll("[data-decision]").forEach((btn) => {
  btn.onclick = () => void handleDecision(btn.dataset.decision);
});

// Panel triggers
$("settingsButton").onclick = () => {
  if (!system) return;
  if (activePanel === "settingsPanel") {
    panel();
  } else {
    panel("settingsPanel");
    void loadSystem().catch((e) => toast(e.message));
  }
};

document.querySelectorAll("[data-close]").forEach((b) => {
  b.onclick = backPanel;
});

$("chooseProject").onclick = $("projectEntry").onclick = () => void openProject();
$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};
window.hoopChooseProject = (path) => void chooseProject(path);

$("nativePicker").onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit.messageHandlers.quit.postMessage({});
$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("analyzerEntry").onclick = () => void openModel();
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
$("analyzerForm").onsubmit = (event) => {
  event.preventDefault();
  void saveModel();
};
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
$("tasksEntry").onclick = async () => {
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

// Keyboard shortcuts: 1 / 2 / 3 / Enter / Esc
document.addEventListener("keydown", (event) => {
  const tag = document.activeElement?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if (event.key === "Escape") {
    if (busy && activePanel === "analyzerPanel") {
      event.preventDefault();
      return;
    }
    if (inputMode) {
      inputMode = false;
      render();
      return;
    }
    if (compareOpen) {
      compareOpen = false;
      render();
      return;
    }
    if (activePanel) {
      backPanel();
      return;
    }
    if (setupOpen) {
      setupOpen = false;
      render();
      return;
    }
    if (demoPhase) {
      demoPhase = "";
      render();
      return;
    }
    return;
  }

  if (typing || activePanel) return;

  const mode = $("companion")?.dataset.mode;
  if (mode === "drift") {
    if (event.key === "1") {
      event.preventDefault();
      void handleDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      compareOpen = !compareOpen;
      render();
    } else if (event.key === "3") {
      event.preventDefault();
      inputMode = true;
      compareOpen = false;
      render();
      $("steerInput").focus();
    }
  }
});

document.addEventListener("toggle", () => render(), true);
window.addEventListener("resize", () => render());

// Expose test/debug hook for deterministic verification without affecting production behavior
window.hoopStreamB3 = {
  dimensions: PILL_DIMENSIONS,
  setDemoState(nextMode, options = {}) {
    if (options.projectName && system) {
      system = { ...system, project: { ...system.project, name: options.projectName, needsSelection: false } };
    }
    panel();
    compareOpen = false;
    inputMode = false;
    if (nextMode === "idle") {
      demoPhase = "";
      setupOpen = false;
      if (system) system.observer.enabled = true;
    } else if (nextMode === "setup") {
      demoPhase = "";
      setupOpen = true;
    } else if (nextMode === "drift") {
      demoPhase = "drift";
      setupOpen = false;
    } else if (nextMode === "input") {
      demoPhase = "drift";
      inputMode = true;
      setupOpen = false;
    } else if (nextMode === "resolved") {
      demoPhase = "resolved";
      setupOpen = false;
    }
    render();
    if (nextMode === "input") $("steerInput").focus();
  }
};

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") {
    setupOpen = true;
    panel();
    render();
  }
};

async function boot() {
  if (location.protocol === "file:") {
    text("idleLabel", "请用 npm start");
    return;
  }
  try {
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
    setupOpen = system.project.needsSelection || (!system.observer.enabled && !state.mission.raw);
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
    setInterval(() => void loadSystem().catch(() => { connected = false; render(); }), 3000);
  } catch {
    text("idleLabel", "未连接");
  }
}

boot();
