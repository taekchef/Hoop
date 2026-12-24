import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

let state;
let system;
let config;
let connected = false;
let activePanel = "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let lastRetainedRule = false;
let retainRuleActive = false;
let spotlightOpen = false;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let demoMode = false;
let demoState = null;
const panelHistory = [];
const changingSessions = new Set();

const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

function conciseLine(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function createDemoState(rules = []) {
  const now = new Date().toISOString();
  const humanDirection = "加一个摘录笔记本，和普通笔记本平级，直接复用现有列表和导航。";
  const agentDirection = "新建 src/excerpt/ 独立子系统，单独做一套侧边栏和排序逻辑。";
  const summary = "助手准备另起一套独立摘录系统，和你要求的平级笔记本偏离较大。";
  return {
    schemaVersion: 1,
    project: { id: "weibei-demo", name: "weibei-app", root: "/demo/weibei-app" },
    session: { id: "demo-excerpt-notebook", title: "平级摘录笔记本", host: "codex", updatedAt: now },
    status: "drift",
    stance: "balance",
    muted: false,
    mission: {
      raw: humanDirection,
      summary: "平级摘录笔记本",
      constraints: ["和普通笔记本平级", "复用现有列表和导航"],
      source: "demo",
      updatedAt: now
    },
    trajectory: {
      summary: agentDirection,
      rationale: "计划创建独立子系统以承载摘录视图。",
      impact: "high",
      reversibility: "hard",
      updatedAt: now
    },
    alignment: { score: 0.34, reasons: [summary] },
    observation: {
      source: "codex-local",
      cursor: 1,
      evidence: [],
      checkedId: "demo-1",
      checkingUntil: 0,
      lastEventAt: now,
      sleeping: false,
      activity: "running",
      error: "",
      queued: false,
      lastCheckAt: Date.now()
    },
    pendingDecision: {
      id: "demo-decision-" + Date.now(),
      kind: "drift",
      title: "方向拉偏",
      summary,
      humanShort: "平级摘录笔记本",
      agentShort: "新建独立摘录系统",
      humanDirection,
      agentDirection,
      why: summary,
      reasons: [summary],
      impact: "high",
      reversibility: "hard",
      instructions: {
        stay: `请按我原本的要求来：${humanDirection}\n不要新建独立子系统：${agentDirection}`,
        compare: `先对比一下两种方案的改动范围和后续维护成本，再由我决定。\n原本要求：${humanDirection}\n当前做法：${agentDirection}`
      },
      createdAt: now
    },
    lastDecision: null,
    memory: {
      rules: rules.length ? rules : [
        { id: "demo-rule-1", text: "新功能尽量复用现有数据模型和侧边栏结构", source: "project-memory", createdAt: now },
        { id: "demo-rule-2", text: "不要未经确认新建独立的顶层模块目录", source: "human-decision", createdAt: now }
      ]
    },
    suppressed: [],
    timeline: [],
    updatedAt: now
  };
}

function demoSystemView() {
  return {
    project: { name: "weibei-app", path: "/demo/weibei-app", needsSelection: false },
    session: demoState.session,
    selection: { automatic: true, pending: demoState.pendingDecision ? 1 : 0 },
    usage: { available: true, requests: 1, completed: 1, failed: 0, inputTokens: 420, outputTokens: 118 },
    observer: { available: true, enabled: true, sessions: 1, error: "" }
  };
}

function activeState() { return demoMode ? demoState : state; }
function activeSystem() { return demoMode ? demoSystemView() : system; }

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
  if (!response.ok) throw new Error(payload.error || "操作未完成，请重试");
  return payload;
}

function toast(message) {
  text("toast", message);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2200);
}

function computeMorphSpec() {
  const view = $("companion").dataset.view || "setup";

  if (activePanel) {
    const panelEl = $(activePanel);
    const measured = panelEl ? panelEl.scrollHeight + 2 : 300;
    return {
      width: 308,
      height: Math.min(620, Math.max(160, measured)),
      cornerRadius: 20,
      transparentShell: false
    };
  }

  if (view === "drift") {
    if (spotlightOpen) {
      return { width: 420, height: 52, cornerRadius: 16, transparentShell: false };
    }
    const driftEl = $("driftCapsule");
    const measuredHeight = driftEl ? Math.ceil(driftEl.getBoundingClientRect().height) : 0;
    const height = Math.max(128, Math.min(144, measuredHeight || 132));
    return { width: 420, height, cornerRadius: 20, transparentShell: false };
  }

  const pillEl = $("miniPill");
  const measuredWidth = pillEl ? Math.ceil(pillEl.getBoundingClientRect().width) : 0;

  if (view === "setup") {
    const width = Math.max(248, Math.min(280, measuredWidth || 256));
    return { width, height: 42, cornerRadius: 21, transparentShell: false };
  }

  if (view === "resolved") {
    const width = Math.max(196, Math.min(248, measuredWidth || 204));
    return { width, height: 38, cornerRadius: 19, transparentShell: false };
  }

  // Resting / listening / aligned / checking / paused mini pill
  const hasCalmPills = !$("calmActionPills").hidden;
  const fallbackWidth = hasCalmPills ? 236 : 180;
  const width = Math.max(168, Math.min(280, measuredWidth || fallbackWidth));
  return { width, height: 38, cornerRadius: 19, transparentShell: false };
}

function sizeNative() {
  const companion = $("companion");
  const view = companion.dataset.view || "setup";
  const showPanel = Boolean(activePanel);

  $("pillStage").hidden = showPanel || view === "drift";
  $("directionCard").hidden = showPanel || view !== "drift";

  const spec = computeMorphSpec();
  companion.dataset.shell = spec.transparentShell ? "transparent" : "native";

  const signature = `${spec.width}:${spec.height}:${spec.cornerRadius}:${spec.transparentShell}`;
  if (signature !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage(spec);
    lastNativeSize = signature;
  }
}

function setSpotlight(open) {
  spotlightOpen = Boolean(open);
  $("driftCapsule").hidden = spotlightOpen;
  $("spotlightBar").hidden = !spotlightOpen;
  $("sayToggleButton").setAttribute("aria-expanded", String(spotlightOpen));
  if (spotlightOpen) {
    requestAnimationFrame(() => $("customSteering").focus());
  }
  sizeNative();
}

function setRetainRule(active) {
  retainRuleActive = Boolean(active);
  $("retainRuleToggle").setAttribute("aria-checked", String(retainRuleActive));
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  $("detailToggle").setAttribute("aria-expanded", String(name === "detailPanel"));
  if (name === "memoryPanel") renderMemory();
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
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function formatModelSummary(cfg) {
  if (!cfg) return { text: "DeepSeek · 去填密钥", ready: false };
  const isDeepseek = !cfg.model || cfg.endpoint === "https://api.deepseek.com" || cfg.model.includes("deepseek");
  const name = isDeepseek ? "DeepSeek" : cfg.model;
  const ready = cfg.mode === "model" && Boolean(cfg.hasApiKey);
  return { text: `${name} · ${ready ? "已就绪" : "去填密钥"}`, ready };
}

function renderMemory() {
  const current = activeState();
  const rules = current?.memory?.rules || [];
  $("memoryDot").hidden = rules.length === 0;
  text("rulesSummary", `${rules.length} 条`);

  const list = $("memoryList");
  if (!list) return;
  list.replaceChildren();

  if (!rules.length) {
    const empty = document.createElement("div");
    empty.className = "memory-empty";
    empty.textContent = "还没有记住的规矩。补充指令时点亮图钉，以后助手就会沿用。";
    list.append(empty);
    sizeNative();
    return;
  }

  const sourceLabels = {
    "human-decision": "纠偏时记住",
    "project-memory": "项目规矩",
    human: "手动添加"
  };

  for (const rule of [...rules].reverse()) {
    const item = document.createElement("article");
    item.className = "memory-item";
    const body = document.createElement("p");
    body.textContent = rule.text;
    const meta = document.createElement("div");
    meta.className = "memory-meta";
    const src = document.createElement("span");
    src.textContent = sourceLabels[rule.source] || "项目规矩";
    const time = document.createElement("span");
    time.textContent = relativeTime(rule.createdAt);
    meta.append(src, time);
    item.append(body, meta);
    list.append(item);
  }
  sizeNative();
}

function render() {
  const currentState = activeState();
  const currentSystem = activeSystem();
  if (!currentState || !currentSystem) return;

  const observing = currentSystem.observer.enabled;
  const hasTask = Boolean(currentState.mission.raw);
  const independent = currentState.observation.source === "codex-local";
  const pending = currentState.pendingDecision;
  const isConnected = demoMode ? true : connected;
  const currentConfig = demoMode ? { mode: "model", hasApiKey: true, model: "deepseek-v4-flash", endpoint: "https://api.deepseek.com" } : config;
  const status = companionStatus(currentState, currentSystem, currentConfig, isConnected);
  const attention = ["fork", "drift"].includes(status.ring);
  const modeled = currentConfig?.mode === "model" && Boolean(currentConfig?.hasApiKey);
  const receipt = status.receipt;
  const showSetup = !demoMode && !observing && !hasTask;

  // Determine morph form & minimal state styling
  const view = showSetup ? "setup" : attention ? "drift" : receipt ? "resolved" : "calm";
  const ringState = showSetup ? "dormant" : status.ring;

  $("companion").dataset.state = ringState;
  $("companion").dataset.view = view;
  $("pillStage").dataset.state = ringState;
  $("pillStage").dataset.view = view;
  $("miniPill").dataset.state = ringState;
  $("miniPill").dataset.view = view;
  $("hoopMark").dataset.state = ringState;
  $("hoopMark").hidden = view === "resolved";
  $("resolvedBadge").hidden = view !== "resolved";

  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Rules memory quick trigger (hidden in setup)
  $("memoryQuickButton").hidden = showSetup;

  // Setup inline controls
  $("setupView").hidden = !showSetup;
  if (showSetup) {
    if (currentSystem.project.needsSelection) {
      text("chooseProject", "选项目");
    } else if (!modeled) {
      text("chooseProject", "配模型");
    } else {
      text("chooseProject", "开始");
    }
  }

  // Calm / Resting mini pill content (project short name + low-contrast status phrase)
  const showCalm = view === "calm";
  $("calmView").hidden = !showCalm;

  const needConnect = !demoMode && observing && !modeled && !attention && !showSetup && !receipt;
  const needRetry = !demoMode && observing && !currentState.muted && modeled && independent && status.ring === "unknown" && currentState.observation.evidence.some((e) => e.role === "assistant") && !attention && !showSetup && !receipt;
  const needResume = !demoMode && observing && currentState.muted && !attention && !showSetup && !receipt;
  $("connectModel").hidden = !needConnect;
  $("retryCheck").hidden = !needRetry;
  $("resumeTask").hidden = !needResume;
  const hasCalmActions = needConnect || needRetry || needResume;
  $("calmActionPills").hidden = !hasCalmActions;

  if (showCalm) {
    const projectLabel = currentSystem.project.needsSelection
      ? "Hoop"
      : (currentSystem.project.name || "Hoop");
    text("projectPillName", projectLabel);
    const statusLabel = ringState === "listening"
      ? "检查中"
      : ringState === "aligned"
        ? "已对齐"
        : ringState === "paused"
          ? "已暂停"
          : ringState === "unknown"
            ? (!isConnected ? "已断开" : "未完成")
            : "盯着中";
    text("calmStatusText", statusLabel);
    $("calmStatusText").hidden = hasCalmActions;
  }

  // Drift card & in-place input bar
  if (attention && pending) {
    text("humanDirection", pending.humanShort || conciseLine(pending.humanDirection));
    text("agentDirection", pending.agentShort || conciseLine(pending.agentDirection));
    text("difference", pending.summary || pending.reasons?.[0] || pending.why || "");
    text("humanFull", pending.humanDirection || "");
    text("agentFull", pending.agentDirection || "");
    if (pending.id !== lastAttention) {
      lastAttention = pending.id;
      $("customSteering").value = "";
      setRetainRule(false);
      setSpotlight(false);
    }
  } else if (spotlightOpen) {
    spotlightOpen = false;
    $("driftCapsule").hidden = false;
    $("spotlightBar").hidden = true;
    $("sayToggleButton").setAttribute("aria-expanded", "false");
  }

  // Resolved compact neutral confirmation pill
  $("receipt").hidden = !receipt || attention || showSetup;
  if (receipt && !attention && !showSetup) {
    const isIgnored = receipt.delivery === "not-required";
    const isManual = receipt.delivery === "manual";
    const title = isIgnored
      ? "已忽略"
      : isManual
        ? "已复制"
        : lastRetainedRule
          ? "已拉回 · 已记住"
          : "已拉回";
    text("receiptTitle", title);

    const showCopy = !demoMode && Boolean(receipt.guidance) && receipt.delivery !== "received";
    $("copyAgain").hidden = !showCopy;
    $("demoReplayResolved").hidden = !demoMode;
    $("demoExitResolved").hidden = !demoMode;
    const showResolvedActions = showCopy || demoMode;
    $("resolvedActions").hidden = !showResolvedActions;
    $("resolvedDivider").hidden = !showResolvedActions;
  }

  document.querySelectorAll("[data-decision]").forEach((b) => { b.disabled = busy || !isConnected; });
  renderMemory();
  sizeNative();
}

function renderSystem() {
  if (!system) return;
  text("projectSummary", system.project.needsSelection ? "未选择" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error || (system.observer.enabled ? `正在盯着 · ${system.observer.sessions} 个任务` : "已暂停")
  );
  const modelInfo = formatModelSummary(config);
  text("analyzerSummary", modelInfo.text);
  text("tasksSummary", system.selection?.pending ? `${system.selection.pending} 条待处理` : "管理");
  text("usageSummary", system.usage?.available === false ? "统计暂不可用" : `今日检查 ${system.usage?.requests || 0} 次`);
  renderUsage();
  render();
}

async function loadSystem() {
  if (changingProject || demoMode) return;
  const next = await api("/api/system");
  if (changingProject || demoMode) return;
  if (system && next.project.path !== system.project.path) {
    [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
    panel();
    lastAttention = "";
  }
  system = next;
  renderSystem();
  if (activePanel === "sessionsPanel") await loadSessions();
}

function startDemo() {
  const preservedRules = demoState?.memory?.rules || [];
  demoMode = true;
  lastRetainedRule = false;
  demoState = createDemoState(preservedRules);
  lastAttention = "";
  setSpotlight(false);
  setRetainRule(false);
  panel();
  render();
}

function exitDemo() {
  demoMode = false;
  lastRetainedRule = false;
  lastAttention = "";
  setSpotlight(false);
  setRetainRule(false);
  panel();
  if (state && system) {
    renderSystem();
  } else {
    render();
  }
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
    $("analyzerKey").placeholder = config.hasApiKey ? "已保存；留空表示不修改" : "填入 API 密钥";
    text("keyStorage", config.keyStorage === "keychain" ? "保存在本机钥匙串" : "来自环境变量");
    text("analyzerStatus", "");
    text("saveModel", start ? "验证并开始" : "验证并保存");
    text("modelScope", `${system.project.name} · 使用自己的密钥，本地直连。`);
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
  $("recentProjects").innerHTML = '<div class="panel-empty">正在查找最近项目…</div>';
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
      const empty = document.createElement("div");
      empty.className = "panel-empty";
      empty.textContent = "未找到最近项目，可手动输入文件夹路径。";
      $("recentProjects").append(empty);
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
    sizeNative();
  } catch (e) {
    $("recentProjects").innerHTML = `<div class="panel-empty">${e.message}</div>`;
  }
}

async function toggleObserver(enabled) {
  try {
    system.observer = await api("/api/observer", { enabled });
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
    else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    toast("已复制到剪贴板");
  } catch {
    toast("复制失败，请手动复制");
  }
}

async function demoDecide(action, customNote, retainRule) {
  const pending = demoState.pendingDecision;
  if (!pending) return;
  const guidance = action === "ignore" ? "" : (customNote || pending.instructions?.[action] || "");
  lastRetainedRule = false;
  if (action === "stay" && retainRule) {
    const ruleText = customNote || pending.humanDirection;
    const exists = demoState.memory.rules.some((r) => r.text.toLowerCase() === ruleText.toLowerCase());
    if (!exists) {
      demoState.memory.rules.push({
        id: "demo-rule-" + Date.now(),
        text: ruleText,
        source: "human-decision",
        createdAt: new Date().toISOString()
      });
    }
    lastRetainedRule = true;
  }
  demoState.pendingDecision = null;
  demoState.status = "resolved";
  demoState.lastDecision = {
    id: "demo-resp-" + Date.now(),
    decisionId: pending.id,
    action,
    guidance,
    delivery: action === "ignore" ? "not-required" : "received",
    at: new Date().toISOString()
  };
  $("customSteering").value = "";
  setRetainRule(false);
  setSpotlight(false);
  render();
}

function prepareDecision(action) {
  const current = activeState();
  if (busy || !current?.pendingDecision) return;
  const customNote = $("customSteering").value.trim();
  const retainRule = retainRuleActive;
  if (demoMode) {
    void demoDecide(action, customNote, retainRule);
    return;
  }
  void submitDecision({
    action,
    session: current.session.id,
    decision: current.pendingDecision.id,
    note: customNote,
    retainRule,
    manual: action !== "ignore" && current.observation.source === "codex-local"
  });
}

async function submitDecision(target) {
  if (busy) return;
  busy = true;
  render();
  try {
    const body = {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision,
      retain_rule: target.retainRule
    };
    if (target.note) body.note = target.note;
    const payload = await api("/api/decision", body);
    state = payload.state;
    lastRetainedRule = target.action === "stay" && Boolean(target.retainRule);
    $("customSteering").value = "";
    setRetainRule(false);
    setSpotlight(false);
    if (target.manual && payload.result.guidance) await copyGuidance(payload.result.guidance);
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
  const controls = [...$("analyzerPanel").querySelectorAll("button, input, select"), $("settingsButton")];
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
    toast(modelStartsObserver ? "已开始盯着项目" : "模型已保存");
  } catch (e) {
    text("analyzerStatus", e.message);
  } finally {
    busy = false;
    controls.forEach((control) => { control.disabled = false; });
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
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text(
    "usageDetails",
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成 · 输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} tokens`
  );
}

function renderSessions() {
  text("sessionsScope", system.project.name + (system.observer.enabled ? " · 新任务自动加入" : " · 已暂停"));
  text("followState", system.selection?.automatic ? "已开启" : "开启");
  const query = $("sessionSearch").value.trim().toLocaleLowerCase();
  const items = sessions.filter((s) => s.title.toLocaleLowerCase().includes(query));
  const list = $("sessionList");
  const signature = JSON.stringify([items, system.observer.enabled, [...changingSessions], query, Math.floor(Date.now() / 60000)]);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "panel-empty";
    empty.textContent = query ? "没有匹配的任务。" : "在 Codex 开始任务后会显示在这里。";
    list.append(empty);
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
    const activity = !item.observing || !system.observer.enabled
      ? "已暂停"
      : item.pending
        ? "方向偏了"
        : item.activity === "running"
          ? "进行中"
          : item.activity === "idle"
            ? "等待消息"
            : "无更新";
    small.textContent = [item.selected ? "当前" : "", activity, relativeTime(item.updatedAt)].filter(Boolean).join(" · ");
    button.append(title, small);
    button.setAttribute("aria-pressed", String(item.selected));
    button.onclick = () => void selectSession(item.id);

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "盯着“" + item.title + "”");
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
    panel();
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ============================================================================
// Event Bindings
// ============================================================================

$("memoryQuickButton").onclick = () => {
  if (activePanel === "memoryPanel") {
    backPanel();
    return;
  }
  panel("memoryPanel");
};

$("rulesEntry").onclick = () => panel("memoryPanel");

$("settingsButton").onclick = () => {
  if (activePanel === "settingsPanel") {
    backPanel();
    return;
  }
  if (system) {
    panel("settingsPanel");
    if (!demoMode) void loadSystem().catch((e) => toast(e.message));
  }
};

$("detailToggle").onclick = () => panel("detailPanel");
$("sayToggleButton").onclick = () => setSpotlight(!spotlightOpen);
$("spotlightBack").onclick = () => setSpotlight(false);
$("retainRuleToggle").onclick = () => setRetainRule(!retainRuleActive);
$("spotlightSend").onclick = () => prepareDecision("stay");
$("customSteering").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    prepareDecision("stay");
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    setSpotlight(false);
  }
});

$("startDemoButton").onclick = startDemo;
$("settingsDemoEntry").onclick = startDemo;
$("demoReplayResolved").onclick = startDemo;
$("demoExitResolved").onclick = exitDemo;

document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });

$("chooseProject").onclick = () => {
  if (!system) return;
  if (system.project.needsSelection) {
    if (window.webkit?.messageHandlers?.projectPicker) {
      window.webkit.messageHandlers.projectPicker.postMessage({});
    } else {
      void openProject();
    }
  } else if (!(config?.mode === "model" && config.hasApiKey)) {
    void openModel(true);
  } else {
    void toggleObserver(true);
  }
};

$("projectEntry").onclick = openProject;
$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};

window.hoopChooseProject = (path) => void chooseProject(path);
$("nativePicker").onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit.messageHandlers.quit.postMessage({});

$("observerToggle").onchange = (event) => void toggleObserver(event.target.checked);
$("analyzerEntry").onclick = $("connectModel").onclick = () => void openModel();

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

$("resumeTask").onclick = async () => {
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已恢复盯着任务");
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

document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});

$("copyAgain").onclick = () => {
  const guidance = activeState()?.lastDecision?.guidance;
  if (guidance) void copyGuidance(guidance);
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

// Keyboard shortcuts: 1 (拉回), 2 (对比), 3 (展开/收起 Spotlight 输入胶囊), Esc (返回 / 收起 / 忽略)
document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (activePanel) {
      backPanel();
      return;
    }
    if (spotlightOpen) {
      setSpotlight(false);
      return;
    }
    if (!$("directionCard").hidden) {
      prepareDecision("ignore");
      return;
    }
    return;
  }

  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }

  if (!activePanel && !$("directionCard").hidden) {
    if (event.key === "1") {
      event.preventDefault();
      prepareDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      prepareDecision("compare");
    } else if (event.key === "3") {
      event.preventDefault();
      setSpotlight(!spotlightOpen);
    }
  }
});

document.addEventListener("toggle", sizeNative, true);
window.addEventListener("resize", sizeNative);

async function boot() {
  if (location.protocol === "file:") {
    toast("请运行 npm start 打开");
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
        if (!demoMode) render();
      } catch {}
    };
    source.onerror = () => {
      connected = false;
      if (!demoMode) render();
    };
    setInterval(() => void loadSystem().catch(() => {
      connected = false;
      if (!demoMode) render();
    }), 3000);
  } catch {
    toast("服务未连接 · 请先启动 Hoop");
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") {
    panel();
    render();
  }
};

boot();
