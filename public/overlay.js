import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
const faces = {
  idle: $("faceIdle"),
  setup: $("faceSetup"),
  drift: $("faceDrift"),
  input: $("faceInput"),
  resolved: $("faceResolved")
};

const ISLAND_SPECS = {
  idle: { width: 164, height: 28, cornerRadius: 14 },
  setup: { width: 236, height: 32, cornerRadius: 16 },
  drift: { width: 468, height: 76, cornerRadius: 24 },
  input: { width: 440, height: 40, cornerRadius: 20 },
  resolved: { width: 176, height: 28, cornerRadius: 14 }
};

const DEMO_SCENARIO = {
  projectName: "weibei-app",
  tag: "偏离",
  driftTitle: "准备引入 Redux 重构现有侧边栏",
  driftOrigin: "保留现有侧边栏，仅修复登录跳转",
  reason: "助手提议引入新状态库并重写侧边栏布局，超出原定的最小修复范围。",
  humanDirection: "保留现有侧边栏和路由结构，只修复登录态过期后的跳转问题，不要引入新的全局状态库。",
  agentDirection: "我准备先安装 Redux Toolkit，把侧边栏和登录状态一起迁到新的 store 里重构。"
};

let state;
let system;
let config;
let connected = false;
let activePanel = "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let inputMode = false;
let retainRule = false;
let dismissedReceiptId = "";
let demoState = "";
const panelHistory = [];
const changingSessions = new Set();

const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

function currentDemoParam() {
  const value = new URLSearchParams(location.search).get("demo");
  return value && Object.hasOwn(ISLAND_SPECS, value) ? value : "";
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

function sizeNative(islandState) {
  let width;
  let height;
  let cornerRadius;

  if (activePanel) {
    const panelEl = $(activePanel);
    width = activePanel === "comparePanel" ? 468 : 360;
    height = Math.min(560, Math.max(180, (panelEl?.scrollHeight || 240) + 4));
    cornerRadius = 24;
  } else {
    const spec = ISLAND_SPECS[islandState] || ISLAND_SPECS.setup;
    width = spec.width;
    height = spec.height;
    cornerRadius = spec.cornerRadius;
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
  if (minutes < 60) return `${minutes} 分钟前更新`;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function setRetainRule(next) {
  retainRule = Boolean(next);
  $("retainRuleBtn").setAttribute("aria-pressed", String(retainRule));
  $("retainRuleBtn").title = retainRule ? "已启用：记住这条规则" : "记住这条规则";
}

function openInputMode() {
  inputMode = true;
  if (demoState) demoState = "input";
  activePanel = "";
  panels.forEach((p) => {
    p.hidden = true;
  });
  render();
  requestAnimationFrame(() => {
    $("steerInput").focus();
  });
}

function closeInputMode() {
  inputMode = false;
  if (demoState === "input") demoState = "drift";
  render();
}

function enterDemo(targetState = "drift") {
  demoState = Object.hasOwn(ISLAND_SPECS, targetState) ? targetState : "drift";
  inputMode = demoState === "input";
  setRetainRule(false);
  $("steerInput").value = "";
  activePanel = "";
  panels.forEach((p) => {
    p.hidden = true;
  });
  render();
  if (demoState === "input") {
    requestAnimationFrame(() => $("steerInput").focus());
  }
}

function exitDemo() {
  demoState = "";
  inputMode = false;
  setRetainRule(false);
  $("steerInput").value = "";
  activePanel = "";
  panels.forEach((p) => {
    p.hidden = true;
  });
  render();
}

function populateDriftCopy(pending) {
  if (demoState) {
    text("driftTag", DEMO_SCENARIO.tag);
    text("driftTitle", DEMO_SCENARIO.driftTitle);
    text("driftOrigin", `原定：${DEMO_SCENARIO.driftOrigin}`);
    text("compareReason", DEMO_SCENARIO.reason);
    text("humanDirection", DEMO_SCENARIO.humanDirection);
    text("agentDirection", DEMO_SCENARIO.agentDirection);
    return;
  }
  if (!pending) return;
  const tag = pending.kind === "fork" ? "分歧" : "偏离";
  const title = pending.reasons?.[0] || pending.why || pending.agentDirection || "检测到方向偏离";
  const origin = pending.humanDirection || state?.mission?.summary || state?.mission?.raw || "保持当前方向";
  text("driftTag", tag);
  text("driftTitle", title);
  text("driftOrigin", `原定：${origin}`);
  text("compareReason", pending.reasons?.[0] || pending.why || "助手方案与原定方向存在差异。");
  text("humanDirection", pending.humanDirection || origin);
  text("agentDirection", pending.agentDirection || title);
}

function resolveIslandState(status) {
  if (demoState) return demoState;
  if (!state || !system) return "setup";
  const attention = ["fork", "drift"].includes(status.ring) && Boolean(state.pendingDecision);
  if (attention) return inputMode ? "input" : "drift";

  const receipt = status.receipt;
  if (receipt && receipt.delivery !== "not-required" && dismissedReceiptId !== receipt.id) {
    return "resolved";
  }

  const hasTask = Boolean(state.mission.raw);
  if (system.project.needsSelection || (!system.observer.enabled && !hasTask)) {
    return "setup";
  }
  return "idle";
}

function render() {
  const companion = $("companion");
  const status = state && system
    ? companionStatus(state, system, config, connected)
    : { ring: "dormant", compact: "开始设置", title: "尚未开始观察", detail: "", receipt: null };

  const islandState = resolveIslandState(status);
  const attention = demoState
    ? demoState === "drift" || demoState === "input"
    : ["fork", "drift"].includes(status.ring) && Boolean(state?.pendingDecision);

  if (attention && !demoState && state?.pendingDecision?.id !== lastAttention) {
    lastAttention = state.pendingDecision.id;
    inputMode = false;
    setRetainRule(false);
    $("steerInput").value = "";
    if (activePanel && activePanel !== "comparePanel") {
      activePanel = "";
      panels.forEach((p) => {
        p.hidden = true;
      });
    }
  }

  companion.dataset.state = demoState
    ? (demoState === "drift" || demoState === "input" ? "drift" : demoState === "resolved" ? "resolved" : "aligned")
    : status.ring;
  companion.dataset.islandState = activePanel
    ? (activePanel === "comparePanel" ? "compare" : "panel")
    : islandState;
  companion.dataset.compact = String(!activePanel && (islandState === "idle" || islandState === "setup" || islandState === "resolved"));

  Object.entries(faces).forEach(([key, el]) => {
    el.hidden = Boolean(activePanel) || key !== islandState;
  });

  // IDLE face content
  const projectLabel = demoState
    ? DEMO_SCENARIO.projectName
    : (system?.project?.name || "weibei-app");
  text("idleProject", projectLabel);
  $("idleTrigger").title = `${projectLabel} · ${status.title || "正在观察"}`;

  // DRIFT & COMPARE content
  if (demoState || state?.pendingDecision) {
    populateDriftCopy(state?.pendingDecision);
  }

  // RESOLVED face content
  if (demoState) {
    text("resolvedLabel", "已拉回");
    text("resolvedPrimaryAction", "重播");
    text("resolvedSecondaryAction", "退出");
    $("resolvedPrimaryAction").hidden = false;
    $("resolvedSecondaryAction").hidden = false;
  } else if (status.receipt) {
    const manual = status.receipt.delivery === "manual";
    text("resolvedLabel", "已拉回");
    text("resolvedPrimaryAction", manual ? "复制" : "设置");
    text("resolvedSecondaryAction", "完成");
    $("resolvedPrimaryAction").hidden = false;
    $("resolvedSecondaryAction").hidden = false;
  }

  // Settings status strip & auxiliary buttons
  text("settingsStatusTitle", status.title);
  text("settingsStatusDetail", status.detail || (system?.project?.name ? `${system.project.name} · ${status.compact}` : ""));
  const modeled = config?.mode === "model" && config?.hasApiKey;
  const independent = state?.observation?.source === "codex-local";
  $("retryCheck").hidden = !(
    system?.observer?.enabled &&
    !state?.muted &&
    modeled &&
    independent &&
    status.ring === "unknown" &&
    state?.observation?.evidence?.some((e) => e.role === "assistant")
  );
  $("resumeTask").hidden = !(system?.observer?.enabled && state?.muted);
  $("copyLastGuidance").hidden = !state?.lastDecision?.guidance;

  document.querySelectorAll("[data-decision]").forEach((button) => {
    button.disabled = busy || (!demoState && !connected);
  });

  window.webkit?.messageHandlers?.status?.postMessage({
    title: demoState ? "示例模式" : status.compact,
    attention,
    observing: Boolean(system?.observer?.enabled)
  });

  sizeNative(islandState);
}

function renderUsage() {
  const usage = system?.usage || {};
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text(
    "usageDetails",
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`
  );
}

function renderSystem() {
  if (!system) return;
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error ||
      (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停")
  );
  text(
    "sessionsEntrySub",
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

async function loadSystem() {
  if (changingProject) return;
  const next = await api("/api/system");
  if (changingProject) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel();
    lastAttention = "";
    dismissedReceiptId = "";
  }
  system = next;
  renderSystem();
  if (activePanel === "sessionsPanel") await loadSessions();
}

async function openModel(start = false) {
  if (system?.project?.needsSelection) {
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
  } catch (error) {
    toast(error.message);
  }
}

async function openProject() {
  if (!system) return;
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
    sizeNative("panel");
  } catch (error) {
    text("recentProjects", error.message);
  }
}

async function toggleObserver(enabled) {
  try {
    system.observer = await api("/api/observer", { enabled });
    renderSystem();
    panel();
  } catch (error) {
    $("observerToggle").checked = system.observer.enabled;
    toast(error.message);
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
    toast("已复制纠正内容，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板，可在设置中复制纠正内容。");
  }
}

async function submitDecision(action, note = "", shouldRetainRule = false) {
  if (demoState) {
    activePanel = "";
    panels.forEach((p) => {
      p.hidden = true;
    });
    inputMode = false;
    if (action === "ignore") {
      exitDemo();
      return;
    }
    demoState = "resolved";
    render();
    return;
  }

  if (busy || !state?.pendingDecision) return;
  busy = true;
  render();
  try {
    const payload = await api("/api/decision", {
      action,
      note,
      retain_rule: shouldRetainRule,
      session_id: state.session.id,
      decision_id: state.pendingDecision.id
    });
    state = payload.state;
    dismissedReceiptId = "";
    inputMode = false;
    setRetainRule(false);
    $("steerInput").value = "";
    if (action !== "ignore" && state.observation.source === "codex-local") {
      await copyGuidance(payload.result.guidance);
    }
    panel();
  } catch (error) {
    toast(error.message);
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
  } catch (error) {
    text("analyzerStatus", error.message);
  } finally {
    busy = false;
    controls.forEach((control) => {
      control.disabled = false;
    });
  }
}

async function chooseProject(path) {
  if (changingProject || !system) return;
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
    dismissedReceiptId = "";
    panel();
    renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (error) {
    text("projectError", error.message);
  } finally {
    changingProject = false;
    $("projectPanel").querySelectorAll("button").forEach((b) => {
      b.disabled = false;
    });
  }
}

function renderSessions() {
  if (!system) return;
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
      } catch (error) {
        delete list.dataset.signature;
        toast(error.message);
      } finally {
        changingSessions.delete(item.id);
        await loadSessions().catch((err) => toast(err.message));
      }
    };
    row.append(button, toggle);
    list.append(row);
  }
  sizeNative("panel");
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
    panel();
  } catch (error) {
    toast(error.message);
  }
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */

$("idleTrigger").onclick = () => {
  if (demoState) {
    enterDemo("drift");
    return;
  }
  if (system) {
    panel("settingsPanel");
    void loadSystem().catch((error) => toast(error.message));
  }
};

$("setupChooseProject").onclick = () => {
  if (demoState) exitDemo();
  void openProject();
};

$("setupDemoButton").onclick = () => enterDemo("drift");

$("setupSettingsButton").onclick = () => {
  if (demoState) exitDemo();
  if (system) {
    panel("settingsPanel");
    void loadSystem().catch((error) => toast(error.message));
  }
};

$("btnCompare").onclick = () => {
  populateDriftCopy(state?.pendingDecision);
  panel("comparePanel");
};

$("btnSpeak").onclick = $("compareSpeak").onclick = () => openInputMode();

$("retainRuleBtn").onclick = () => setRetainRule(!retainRule);

$("steerForm").onsubmit = (event) => {
  event.preventDefault();
  const note = $("steerInput").value.trim();
  void submitDecision("stay", note, retainRule);
};

$("resolvedPrimaryAction").onclick = () => {
  if (demoState) {
    enterDemo("drift");
    return;
  }
  if (state?.lastDecision?.guidance && state.lastDecision.delivery === "manual") {
    void copyGuidance(state.lastDecision.guidance);
  } else if (system) {
    panel("settingsPanel");
  }
};

$("resolvedSecondaryAction").onclick = () => {
  if (demoState) {
    exitDemo();
    return;
  }
  if (state?.lastDecision?.id) {
    dismissedReceiptId = state.lastDecision.id;
  }
  render();
};

document.querySelectorAll("[data-decision]").forEach((button) => {
  button.onclick = () => void submitDecision(button.dataset.decision);
});

document.querySelectorAll("[data-close]").forEach((button) => {
  button.onclick = backPanel;
});

$("projectEntry").onclick = () => void openProject();
$("analyzerEntry").onclick = () => void openModel();
$("demoEntry").onclick = () => enterDemo("drift");
$("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try {
    await loadSessions();
    panel("sessionsPanel");
  } catch (error) {
    toast(error.message);
  }
};

$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};
$("nativePicker").onclick = () => window.webkit?.messageHandlers?.projectPicker?.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit?.messageHandlers?.quit?.postMessage({});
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
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");
$("resumeTask").onclick = async () => {
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已继续观察此任务。");
  } catch (error) {
    toast(error.message);
  }
};
$("retryCheck").onclick = async () => {
  $("retryCheck").disabled = true;
  try {
    const result = await api("/api/retry", { session_id: state.session.id });
    state = result.state;
    render();
  } catch (error) {
    toast(error.message);
  } finally {
    $("retryCheck").disabled = false;
  }
};
$("copyLastGuidance").onclick = () => void copyGuidance(state?.lastDecision?.guidance);

document.addEventListener("keydown", (event) => {
  const targetTag = event.target?.tagName;
  const typing = targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT";

  if (event.key === "Escape") {
    if (busy && activePanel === "analyzerPanel") {
      event.preventDefault();
      return;
    }
    if (activePanel) {
      backPanel();
      return;
    }
    if (inputMode || demoState === "input") {
      closeInputMode();
      return;
    }
    const islandState = $("companion").dataset.islandState;
    if (islandState === "drift") {
      void submitDecision("ignore");
      return;
    }
    if (islandState === "resolved") {
      $("resolvedSecondaryAction").click();
    }
    return;
  }

  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

  const islandState = $("companion").dataset.islandState;
  if (islandState === "drift") {
    if (event.key === "1") {
      event.preventDefault();
      void submitDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      $("btnCompare").click();
    } else if (event.key === "3") {
      event.preventDefault();
      openInputMode();
    }
  }
});

document.addEventListener("toggle", () => {
  if (activePanel) sizeNative("panel");
}, true);

window.addEventListener("resize", () => {
  sizeNative($("companion").dataset.islandState);
});

window.hoopChooseProject = (path) => void chooseProject(path);
window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") panel("settingsPanel");
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") {
    if (!activePanel) panel("settingsPanel");
  }
};

async function boot() {
  const requestedDemo = currentDemoParam();
  if (requestedDemo) {
    enterDemo(requestedDemo);
  }

  if (location.protocol === "file:") {
    if (!requestedDemo) enterDemo("setup");
    return;
  }

  try {
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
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
    setInterval(() => {
      void loadSystem().catch(() => {
        connected = false;
        render();
      });
    }, 3000);
  } catch {
    connected = false;
    if (!demoState) render();
  }
}

boot();
