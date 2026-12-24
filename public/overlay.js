import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeHeight = 0;
let previousReceipt;
let lastRetainedRule = false;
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

function createDemoState(rules = []) {
  const now = new Date().toISOString();
  const humanDirection = "加一个摘录笔记本，和普通笔记本平级，直接复用现有列表和导航。";
  const agentDirection = "新建 src/excerpt/ 独立子系统，单独做一套侧边栏和排序逻辑。";
  const summary = "助手准备另起一套独立摘录系统，和你要求的平级笔记本不太一样。";
  return {
    schemaVersion: 1,
    project: { id: "weibei-demo", name: "weibei-app", root: "/demo/weibei-app" },
    session: { id: "demo-excerpt-notebook", title: "新增摘录笔记本", host: "codex", updatedAt: now },
    status: "drift",
    stance: "balance",
    muted: false,
    mission: {
      raw: humanDirection,
      summary: "新增摘录笔记本",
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
      title: "方向有点偏",
      summary,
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
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2400);
}

function sizeNative() {
  const content = activePanel ? $(activePanel) : $("mainView");
  const compact = !activePanel && !expanded;
  $("companion").dataset.compact = String(compact);
  const height = compact ? 56 : Math.min(680, 62 + content.scrollHeight);
  const width = compact ? 296 : 392;
  const size = width + ":" + height;
  if (size !== lastNativeHeight) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width });
    lastNativeHeight = size;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  panels.forEach((p) => { p.hidden = p.id !== name; });
  $("mainView").hidden = Boolean(name) || !expanded;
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

function minimalStatusLabel(ring, currentSystem, hasTask, isConnected) {
  if (!isConnected) return "连接已断开";
  if (currentSystem.project.needsSelection) return "尚未连接项目";
  const prefix = currentSystem.project.name;
  const map = {
    drift: "方向有点偏",
    fork: "方向有点偏",
    aligned: "方向一致",
    resolved: "已调整方向",
    listening: "正在核对",
    awaiting: "等待助手读取",
    paused: "已暂停",
    dormant: hasTask ? "待命中" : "等待任务",
    unknown: "等待核对"
  };
  return `${prefix} · ${map[ring] || "待命中"}`;
}

function formatModelSummary(cfg) {
  if (!cfg) return { text: "DeepSeek · 去填密钥", ready: false };
  const isDeepseek = !cfg.model || cfg.endpoint === "https://api.deepseek.com" || cfg.model.includes("deepseek");
  const name = isDeepseek ? "DeepSeek" : cfg.model;
  const ready = cfg.mode === "model" && Boolean(cfg.hasApiKey);
  return {
    text: `${name} · ${ready ? "已就绪" : "去填密钥"}`,
    ready
  };
}

function renderMemory() {
  const current = activeState();
  const rules = current?.memory?.rules || [];
  const countEl = $("memoryQuickCount");
  if (countEl) {
    countEl.textContent = String(rules.length);
    countEl.hidden = rules.length === 0;
  }

  const list = $("memoryList");
  if (!list) return;
  list.replaceChildren();

  if (!rules.length) {
    const empty = document.createElement("div");
    empty.className = "memory-empty";
    empty.textContent = "还没有记住的规矩。纠偏时勾选“顺便记住这条规矩”，以后助手就会沿用。";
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
  const taskName = currentState.session.title || currentState.mission.summary;

  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  // Topbar
  const displayTitle = hasTask ? taskName : "Hoop";
  const displaySubtitle = minimalStatusLabel(status.ring, currentSystem, hasTask, isConnected);
  text("statusTitle", displayTitle);
  text("contextLabel", displaySubtitle);
  $("statusButton").title = `${displayTitle} · ${displaySubtitle}`;

  // Setup vs Task view
  const showSetup = !demoMode && !observing && !hasTask;
  $("setupView").hidden = !showSetup;
  $("taskView").hidden = showSetup;

  // Setup rows
  const projEl = $("setupProject");
  text("setupProject", currentSystem.project.needsSelection ? "选一个文件夹" : currentSystem.project.name);
  projEl?.parentElement?.classList.toggle("is-ready", !currentSystem.project.needsSelection);

  const modelInfo = formatModelSummary(currentConfig);
  text("setupModelSummary", modelInfo.text);
  $("setupModelSummary")?.parentElement?.classList.toggle("is-ready", modelInfo.ready);

  const readyToStart = currentSystem.observer.available && !currentSystem.project.needsSelection && modeled;
  $("startObserver").disabled = !readyToStart;
  text(
    "startObserver",
    !currentSystem.observer.available
      ? "未找到本机 Codex 任务目录"
      : readyToStart
        ? "开始盯着这个项目"
        : "先选项目并填好密钥"
  );

  // Calm / Aligned state
  const receipt = status.receipt;
  $("calmState").hidden = attention || Boolean(receipt);
  if (!attention && !receipt) {
    const headline = status.ring === "aligned"
      ? "目前方向一致，不需要你操心。"
      : status.ring === "listening"
        ? "正在核对助手的最新回复。"
        : status.ring === "paused"
          ? "已暂停盯着这个任务。"
          : !hasTask
            ? "等待你在 Codex 里开始一个任务。"
            : status.title;
    text("taskStatus", headline);

    const goalEl = $("missionGoal");
    if (hasTask) {
      goalEl.textContent = currentState.mission.raw;
      goalEl.hidden = false;
    } else {
      goalEl.hidden = true;
    }

    const rulesCount = currentState.memory?.rules?.length || 0;
    const metaBits = [];
    const ts = relativeTime(currentState.observation.lastEventAt || (hasTask && currentState.updatedAt));
    if (ts) metaBits.push(`最近检查：${ts}`);
    if (rulesCount) metaBits.push(`已记住 ${rulesCount} 条规矩`);
    const calmDetailText = status.ring === "aligned"
      ? (metaBits.join(" · ") || "有偏离时会自动提醒你。")
      : status.detail;
    text("statusDetail", calmDetailText);
    text("lastSeen", "");
  }

  $("connectModel").hidden = demoMode || !observing || modeled || attention;
  $("retryCheck").hidden = demoMode || !observing || currentState.muted || !modeled || !independent || status.ring !== "unknown" || !currentState.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = demoMode || !observing || !currentState.muted;
  $("idleDemoButton").hidden = demoMode || attention || Boolean(receipt) || hasTask;
  $("refreshButton").hidden = demoMode;

  // Drift / Fork decision view
  $("directionCard").hidden = !attention;
  if (attention && pending) {
    text("difference", pending.summary || pending.reasons?.[0] || pending.why);
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    if (pending.id !== lastAttention) {
      lastAttention = pending.id;
      expanded = true;
      $("customSteering").value = "";
      $("retainRuleToggle").checked = false;
    }
  }

  $("demoInlineControls").hidden = !demoMode;
  $("collapseButton").hidden = demoMode;

  // Auto-collapse when live receipt is delivered
  if (!demoMode && receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  // Resolved Receipt view
  $("receipt").hidden = !receipt || attention;
  if (receipt && !attention) {
    const isIgnored = receipt.delivery === "not-required";
    const isManual = receipt.delivery === "manual";
    const title = isIgnored
      ? "已忽略这次提醒"
      : isManual
        ? "纠偏内容已复制"
        : "已把新方向传给助手";
    const detail = isIgnored
      ? "这次保持安静，不代表接受新方案。"
      : isManual
        ? "粘贴到 Codex 对话里即可生效。"
        : demoMode
          ? "助手会按你刚确认的方向继续，接下来保持安静。"
          : "已送达当前会话，接下来会继续帮你盯着。";

    text("receiptTitle", title);
    text("receiptDetail", detail);

    const quoteEl = $("confirmedGuidance");
    if (receipt.guidance) {
      quoteEl.textContent = receipt.guidance;
      quoteEl.hidden = false;
    } else {
      quoteEl.hidden = true;
    }

    $("receiptRetained").hidden = !lastRetainedRule;
    $("copyAgain").hidden = demoMode || !receipt.guidance || receipt.delivery === "received";
    $("demoReplayResolved").hidden = !demoMode;
    $("demoExitResolved").hidden = !demoMode;
    $("receiptCollapse").hidden = demoMode;
  }

  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("mainView").hidden = Boolean(activePanel) || !expanded;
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
  panel();
  render();
}

function exitDemo() {
  demoMode = false;
  lastRetainedRule = false;
  lastAttention = "";
  panel();
  if (state && system) {
    expanded = !system.observer.enabled && !state.mission.raw;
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
    text("keyStorage", config.keyStorage === "keychain" ? "密钥保存在本机钥匙串" : "读取自 HOOP_ANALYZER_API_KEY 环境变量");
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
  $("recentProjects").textContent = "正在查找最近的项目…";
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
      $("recentProjects").textContent = "还没找到最近项目，可以手动填一个文件夹路径。";
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
    sizeNative();
  } catch (e) {
    text("recentProjects", e.message);
  }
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
  $("retainRuleToggle").checked = false;
  render();
}

function prepareDecision(action) {
  const current = activeState();
  if (busy || !current?.pendingDecision) return;
  const customNote = $("customSteering").value.trim();
  const retainRule = Boolean($("retainRuleToggle").checked);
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
    $("retainRuleToggle").checked = false;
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
    toast(modelStartsObserver ? "已开始盯着这个项目" : "模型已保存");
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
  text("sessionsScope", system.project.name + (system.observer.enabled ? " · 新任务会自动加入" : " · 已暂停盯着此项目"));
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
    p.className = "meta-note";
    p.textContent = query ? "没有匹配的任务。" : "在 Codex 里开始任务后，会出现在这里。";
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
    const activity = !item.observing || !system.observer.enabled
      ? "已暂停"
      : item.pending
        ? "方向有点偏"
        : item.activity === "running"
          ? "进行中"
          : item.activity === "idle"
            ? "等待消息"
            : "最近无更新";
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

// Event bindings
$("statusButton").onclick = () => {
  expanded = !expanded;
  panel();
  render();
};

const collapse = () => {
  expanded = false;
  panel();
  render();
};

$("collapseButton").onclick = collapse;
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

$("startDemoButton").onclick = startDemo;
$("idleDemoButton").onclick = startDemo;
$("settingsDemoEntry").onclick = startDemo;
$("demoReplayButton").onclick = startDemo;
$("demoReplayResolved").onclick = startDemo;
$("demoExitButton").onclick = exitDemo;
$("demoExitResolved").onclick = exitDemo;

$("refreshButton").onclick = async () => {
  try {
    [state, system] = await Promise.all([api("/api/state"), api("/api/system")]);
    renderSystem();
    toast("已刷新");
  } catch (e) {
    toast(e.message);
  }
};

document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = backPanel; });
$("chooseProject").onclick = $("projectEntry").onclick = openProject;
$("projectForm").onsubmit = (event) => {
  event.preventDefault();
  void chooseProject($("projectPath").value.trim());
};
window.hoopChooseProject = (path) => void chooseProject(path);
$("nativePicker").onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => window.webkit.messageHandlers.quit.postMessage({});

$("startObserver").onclick = () => {
  if (system.project.needsSelection) void openProject();
  else if (config?.mode === "model" && config.hasApiKey) void toggleObserver(true);
  else void openModel(true);
};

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
    toast("已恢复盯着这个任务");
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

// Keyboard shortcuts: 1 (stay), 2 (compare), 3 (ignore), Esc (back / collapse)
document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape") {
    if (activePanel) backPanel();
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
    text("statusTitle", "Hoop");
    text("contextLabel", "请运行 npm start 打开");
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
    text("statusTitle", "Hoop");
    text("contextLabel", "服务未连接 · 点击重试");
    $("statusButton").onclick = () => {
      $("statusButton").onclick = () => {
        expanded = !expanded;
        panel();
        render();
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
    render();
  }
};

boot();
