import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

let state;
let system;
let config;
let connected = false;
let expanded = true;
let activePanel = "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let previousReceipt;
let lastRetainedRule = false;
let retainRuleActive = false;
let spotlightOpen = false;
let detailOpen = false;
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

function sizeNative() {
  const companion = $("companion");
  const compact = !activePanel && !expanded;
  companion.dataset.compact = String(compact);
  $("compactPill").hidden = !compact;
  $("compactPill").setAttribute("aria-expanded", String(!compact));
  $("mainView").hidden = Boolean(activePanel) || compact;

  const view = companion.dataset.view || "setup";
  const width = compact ? 240 : (!activePanel && ["setup", "calm", "resolved"].includes(view) ? 296 : 320);
  const content = activePanel ? $(activePanel) : (compact ? $("compactPill") : $("mainView"));
  const height = compact ? 46 : Math.min(620, Math.max(180, content.scrollHeight + 2));
  const size = width + ":" + height;
  if (size !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width });
    lastNativeSize = size;
  }
}

function setSpotlight(open) {
  spotlightOpen = Boolean(open);
  $("spotlightBar").hidden = !spotlightOpen;
  $("sayToggleButton").setAttribute("aria-expanded", String(spotlightOpen));
  if (spotlightOpen) {
    requestAnimationFrame(() => $("customSteering").focus());
  }
  sizeNative();
}

function setDetail(open) {
  detailOpen = Boolean(open);
  $("detailDrawer").hidden = !detailOpen;
  $("detailToggle").setAttribute("aria-expanded", String(detailOpen));
  $("detailToggle").textContent = detailOpen ? "收起 ⌄" : "详情 ›";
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

function compactSummary(ring, currentSystem, hasTask, isConnected) {
  if (!isConnected) return "连接已断开";
  if (currentSystem.project.needsSelection) return "Hoop · 选择项目";
  const prefix = currentSystem.project.name;
  const map = {
    drift: "方向偏了",
    fork: "方向分叉",
    aligned: "方向一致",
    resolved: "已拉回",
    listening: "正在检查",
    awaiting: "等待送达",
    paused: "已暂停",
    dormant: hasTask ? "待命中" : "等待任务",
    unknown: "等待检查"
  };
  return `${prefix} · ${map[ring] || "待命中"}`;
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

  const list = $("memoryList");
  if (!list) return;
  list.replaceChildren();

  if (!rules.length) {
    const empty = document.createElement("div");
    empty.className = "memory-empty";
    empty.textContent = "还没有记住的规矩。说一句时点亮图钉，以后助手就会沿用。";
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

  // Determine active HUD view & optical ring state
  const view = showSetup ? "setup" : attention ? "drift" : receipt ? "resolved" : "calm";
  const ringState = showSetup ? "dormant" : status.ring;

  $("companion").dataset.state = ringState;
  $("companion").dataset.view = view;
  $("heroStage").dataset.state = ringState;
  $("directionRing").dataset.state = ringState;
  $("compactRing").dataset.state = ringState;

  text("compactLabel", compactSummary(ringState, currentSystem, hasTask, isConnected));
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Frameless corner chrome
  $("projectPill").hidden = showSetup;
  text("projectPillName", currentSystem.project.name || "Hoop");
  $("demoExitChip").hidden = !demoMode;
  $("memoryQuickButton").hidden = showSetup;

  // Views visibility
  $("setupView").hidden = !showSetup;
  $("taskView").hidden = showSetup;

  // Setup View
  if (showSetup) {
    if (currentSystem.project.needsSelection) {
      text("setupHint", "选个项目，开始盯着");
      text("chooseProject", "选择项目");
    } else if (!modeled) {
      text("setupHint", `${currentSystem.project.name} · 填个密钥即可开始`);
      text("chooseProject", "配置模型");
    } else {
      text("setupHint", `${currentSystem.project.name} · 已就绪`);
      text("chooseProject", "开始盯着");
    }
  }

  // Calm / Aligned / Listening / Paused View
  $("calmState").hidden = attention || Boolean(receipt);
  if (!showSetup && !attention && !receipt) {
    const anchor = conciseLine(currentState.session.title || currentState.mission.summary || currentState.mission.raw);
    const goalEl = $("missionGoal");
    if (anchor) {
      goalEl.textContent = anchor;
      goalEl.hidden = false;
    } else {
      goalEl.hidden = true;
    }

    const label = ringState === "aligned"
      ? "方向一致"
      : ringState === "listening"
        ? "正在检查"
        : ringState === "paused"
          ? "已暂停"
          : !hasTask
            ? "等待任务"
            : status.compact;
    text("taskStatus", label);
  }

  $("connectModel").hidden = demoMode || !observing || modeled || attention;
  $("retryCheck").hidden = demoMode || !observing || currentState.muted || !modeled || !independent || status.ring !== "unknown" || !currentState.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = demoMode || !observing || !currentState.muted;
  $("idleDemoButton").hidden = demoMode || attention || Boolean(receipt) || hasTask;

  // Drift / Fork View
  $("directionCard").hidden = !attention;
  if (attention && pending) {
    text("humanDirection", pending.humanShort || conciseLine(pending.humanDirection));
    text("agentDirection", pending.agentShort || conciseLine(pending.agentDirection));
    text("difference", pending.summary || pending.reasons?.[0] || pending.why || "");
    text("humanFull", pending.humanDirection || "");
    text("agentFull", pending.agentDirection || "");
    if (pending.id !== lastAttention) {
      lastAttention = pending.id;
      expanded = true;
      $("customSteering").value = "";
      setRetainRule(false);
      setSpotlight(false);
      setDetail(false);
    }
  }

  // Auto-collapse when live receipt is delivered
  if (!demoMode && receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  // Resolved Receipt View
  $("receipt").hidden = !receipt || attention;
  if (receipt && !attention) {
    const isIgnored = receipt.delivery === "not-required";
    const isManual = receipt.delivery === "manual";
    const title = isIgnored
      ? "已忽略"
      : isManual
        ? "已复制指令"
        : "已拉回";
    const sub = lastRetainedRule
      ? "已记住这条规矩"
      : isIgnored
        ? "这次保持安静"
        : isManual
          ? "粘贴到 Codex 即可生效"
          : "方向已对齐，继续盯着";

    text("receiptTitle", title);
    text("receiptDetail", sub);

    $("copyAgain").hidden = demoMode || !receipt.guidance || receipt.delivery === "received";
    $("demoReplayResolved").hidden = !demoMode;
    $("demoExitResolved").hidden = !demoMode;
    $("receiptCollapse").hidden = demoMode;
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
    expanded = !next.observer.enabled;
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
  expanded = true;
  setSpotlight(false);
  setDetail(false);
  setRetainRule(false);
  panel();
  render();
}

function exitDemo() {
  demoMode = false;
  lastRetainedRule = false;
  lastAttention = "";
  setSpotlight(false);
  setDetail(false);
  setRetainRule(false);
  panel();
  if (state && system) {
    expanded = true;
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
    expanded = true;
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
  setDetail(false);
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
    setDetail(false);
    if (target.manual && payload.result.guidance) await copyGuidance(payload.result.guidance);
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
    expanded = true;
    panel();
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ============================================================================
// Event Bindings
// ============================================================================

const collapse = () => {
  expanded = false;
  panel();
  render();
};

$("compactPill").onclick = () => {
  expanded = true;
  panel();
  render();
};

$("projectPill").onclick = () => {
  if (!demoMode) collapse();
};

$("calmCollapseButton").onclick = collapse;
$("receiptCollapse").onclick = collapse;

$("memoryQuickButton").onclick = () => {
  if (activePanel === "memoryPanel") {
    backPanel();
    return;
  }
  expanded = true;
  panel("memoryPanel");
};

$("settingsButton").onclick = () => {
  if (activePanel === "settingsPanel") {
    backPanel();
    return;
  }
  if (system) {
    expanded = true;
    panel("settingsPanel");
    if (!demoMode) void loadSystem().catch((e) => toast(e.message));
  }
};

$("detailToggle").onclick = () => setDetail(!detailOpen);
$("sayToggleButton").onclick = () => setSpotlight(!spotlightOpen);
$("retainRuleToggle").onclick = () => setRetainRule(!retainRuleActive);
$("spotlightSend").onclick = () => prepareDecision("stay");
$("customSteering").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    prepareDecision("stay");
  }
});

$("startDemoButton").onclick = startDemo;
$("idleDemoButton").onclick = startDemo;
$("settingsDemoEntry").onclick = startDemo;
$("demoReplayResolved").onclick = startDemo;
$("demoExitChip").onclick = exitDemo;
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

// Keyboard shortcuts: 1 (stay), 2 (compare), 3 (ignore), Esc (close spotlight / back / collapse)
document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (activePanel) backPanel();
    else if (spotlightOpen) setSpotlight(false);
    else if (detailOpen) setDetail(false);
    else {
      expanded = false;
      panel();
    }
    render();
    return;
  }

  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }

  if (!activePanel && expanded && !$("directionCard").hidden) {
    if (event.key === "1") {
      event.preventDefault();
      prepareDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      prepareDecision("compare");
    } else if (event.key === "3") {
      event.preventDefault();
      prepareDecision("ignore");
    }
  }
});

document.addEventListener("toggle", sizeNative, true);
window.addEventListener("resize", sizeNative);

async function boot() {
  if (location.protocol === "file:") {
    text("setupHint", "请运行 npm start 打开");
    return;
  }
  try {
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
    expanded = true;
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
    text("setupHint", "服务未连接 · 请先启动 Hoop");
  }
}

window.hoopNativeAction = (action) => {
  if (busy || !system) return;
  if (action === "settings") $("settingsButton").click();
  if (action === "pause") void toggleObserver(!system.observer.enabled);
  if (action === "show") {
    expanded = true;
    panel();
    render();
  }
};

boot();
