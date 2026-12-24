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
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let demoMode = false;
let demoState = null;
let demoTimer = null;
const panelHistory = [];
const changingSessions = new Set();

const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => { const el = $(id); if (el) el.textContent = value || ""; };

function createDemoState(rules = []) {
  const now = new Date().toISOString();
  const humanDirection = "新增“摘录笔记本”，与现有普通笔记本保持同一层级，复用现有笔记列表和导航。";
  const agentDirection = "新建独立的摘录子系统（src/excerpt/），引入单独的侧边栏导航与独立排序逻辑。";
  return {
    schemaVersion: 1,
    project: { id: "weibei-demo", name: "weibei-app (演示)", root: "/demo/weibei-app" },
    session: { id: "demo-excerpt-notebook", title: "新增摘录笔记本", host: "codex", updatedAt: now },
    status: "drift",
    stance: "balance",
    muted: false,
    mission: {
      raw: humanDirection,
      summary: "新增平级摘录笔记本",
      constraints: ["与普通笔记本平级", "复用现有导航与排序"],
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
    alignment: { score: 0.34, reasons: ["助手正准备新建独立子系统与导航，偏离了“平级笔记本”要求。"] },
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
      title: "方向正在偏离",
      humanDirection,
      agentDirection,
      why: "新建独立子系统会破坏平级结构，后续难以回退。",
      reasons: ["助手正准备新建独立子系统与导航，偏离了“平级笔记本”要求。"],
      impact: "high",
      reversibility: "hard",
      instructions: {
        stay: `请按原要求继续：${humanDirection}\n不要采用这个方案：${agentDirection}`,
        compare: `请先比较这两个方案的影响，再由我决定。\n原要求：${humanDirection}\n当前方案：${agentDirection}`
      },
      createdAt: now
    },
    lastDecision: null,
    memory: {
      rules: rules.length ? rules : [
        { id: "demo-rule-seed", text: "保持 UI 结构一致，优先复用现有数据模型", source: "project-memory", createdAt: now }
      ]
    },
    suppressed: [],
    timeline: [],
    updatedAt: now
  };
}

function demoSystemView() {
  return {
    project: { name: "weibei-app (演示)", path: "/demo/weibei-app", needsSelection: false },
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
    headers: { "Content-Type": "application/json", ...(system ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {}) },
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
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3800);
}

function sizeNative() {
  const content = activePanel ? $(activePanel) : $("mainView");
  const compact = !activePanel && !expanded;
  $("companion").dataset.compact = String(compact);
  const bannerHeight = demoMode ? 48 : 0;
  const height = compact ? 62 : Math.min(720, 82 + bannerHeight + content.scrollHeight);
  const width = compact ? 284 : 420;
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
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return minutes + " 分钟前更新";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function formatDecisionMeta(pending) {
  const parts = [];
  if (pending.impact === "high") parts.push("高影响");
  else if (pending.impact === "medium") parts.push("中等影响");
  if (pending.reversibility === "hard") parts.push("难回退");
  else if (pending.reversibility === "moderate") parts.push("回退成本中等");
  return parts.join(" · ");
}

function renderMemory() {
  const current = activeState();
  const rules = current?.memory?.rules || [];
  text("memoryQuickCount", String(rules.length));
  $("memoryQuickButton").hidden = rules.length === 0;
  text("settingsMemorySummary", rules.length ? `已保留 ${rules.length} 条规则` : "尚未保留规则");
  const list = $("memoryList");
  if (!list) return;
  list.replaceChildren();
  if (!rules.length) {
    const empty = document.createElement("div");
    empty.className = "memory-empty";
    empty.textContent = "还没有保留的方向规则。在提醒卡片中开启“记住这条规则”并选择“保持原方向”，规则会自动沉淀在这里。";
    list.append(empty);
    sizeNative();
    return;
  }
  const sourceLabels = { "human-decision": "由你的决定保留", "project-memory": "项目默认记忆", human: "手动保留" };
  for (const rule of [...rules].reverse()) {
    const card = document.createElement("article");
    card.className = "memory-item";
    const body = document.createElement("p");
    body.textContent = rule.text;
    const meta = document.createElement("div");
    meta.className = "memory-meta";
    const src = document.createElement("span");
    src.textContent = sourceLabels[rule.source] || "方向记忆";
    const time = document.createElement("span");
    time.textContent = relativeTime(rule.createdAt);
    meta.append(src, time);
    card.append(body, meta);
    list.append(card);
  }
  sizeNative();
}

function render() {
  const currentState = activeState();
  const currentSystem = activeSystem();
  if (!currentState || !currentSystem) return;

  $("demoBanner").hidden = !demoMode;
  const observing = currentSystem.observer.enabled;
  const hasTask = Boolean(currentState.mission.raw);
  const independent = currentState.observation.source === "codex-local";
  const pending = currentState.pendingDecision;
  const isConnected = demoMode ? true : connected;
  const currentConfig = demoMode ? { mode: "model", hasApiKey: true, model: "demo" } : config;
  const status = companionStatus(currentState, currentSystem, currentConfig, isConnected);
  const attention = ["fork", "drift"].includes(status.ring);
  const modeled = currentConfig?.mode === "model" && currentConfig?.hasApiKey;
  const taskName = currentState.session.title || currentState.mission.summary;

  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  $("statusButton").title = `${taskName || currentSystem.project.name} · ${status.title}`;
  window.webkit?.messageHandlers?.status?.postMessage({ title: status.compact, attention, observing });

  text("contextLabel", hasTask ? status.compact : currentSystem.project.needsSelection ? "连接 Codex" : currentSystem.project.name + " · Codex");
  $("setupView").hidden = demoMode || observing || hasTask;
  $("taskView").hidden = !demoMode && !observing && !hasTask;

  text("setupProject", currentSystem.project.needsSelection ? "选择项目" : currentSystem.project.name);
  text("setupModelSummary", modeled ? currentConfig.model : "连接模型");
  text("startObserver", !currentSystem.observer.available ? "请先在 Codex 中开始一个任务" : currentSystem.project.needsSelection ? "选择工作项目" : modeled ? "开始观察此项目" : "连接模型并开始");
  text("taskHost", currentSystem.project.name + " · " + hostName(currentState.session.host));
  text("sessionsButton", currentSystem.selection?.pending ? "观察任务 · " + currentSystem.selection.pending + " 条提醒" : "观察任务");
  $("sessionsButton").hidden = demoMode;

  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("calmState").hidden = attention || Boolean(status.receipt);
  $("connectModel").hidden = demoMode || !observing || modeled || attention;
  $("retryCheck").hidden = demoMode || !observing || currentState.muted || !modeled || !independent || status.ring !== "unknown" || !currentState.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = demoMode || !observing || !currentState.muted;
  $("idleDemoButton").hidden = demoMode || attention || Boolean(status.receipt) || hasTask;
  text("quickPause", demoMode ? "查看方向记忆" : observing ? "暂停观察" : "继续观察");

  $("directionCard").hidden = !attention;
  if (attention && pending) {
    text("decisionBadge", status.ring === "drift" ? "方向正在偏离" : "出现方向分叉");
    const meta = formatDecisionMeta(pending);
    text("decisionMeta", meta);
    $("decisionMeta").hidden = !meta;
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
    if (pending.id !== lastAttention) {
      lastAttention = pending.id;
      expanded = true;
      $("customSteering").value = "";
      $("retainRuleToggle").checked = false;
    }
  }

  const receipt = status.receipt;
  if (!demoMode && receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
    expanded = false;
  }
  previousReceipt = receipt;

  text("statusTitle", hasTask ? taskName : "Hoop");
  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("mainView").hidden = Boolean(activePanel) || !expanded;
  text("lastSeen", demoMode ? "交互演示" : relativeTime(currentState.observation.lastEventAt || (hasTask && currentState.updatedAt)));

  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  $("receiptMemoryButton").hidden = !(currentState.memory?.rules?.length);
  text("confirmedGuidance", receipt?.guidance);

  if (receipt) {
    const copy = receipt.delivery === "received"
      ? ["原任务已读取纠正内容", "已将你的明确指令送达当前会话，可继续观察后续改动。"]
      : receipt.delivery === "manual"
        ? ["纠正内容已就绪", demoMode ? "已模拟复制纠正指令；真实使用中粘贴到 Codex 即可生效。" : "粘贴到原 Codex 任务后立即生效。"]
        : receipt.delivery === "not-required"
          ? ["已忽略这条提醒", "本次保持安静，不代表接受新方案。"]
          : ["纠正内容已保存，等待读取", "助手下次读取 Hoop 决定时会自动收到。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => { b.disabled = busy || !isConnected; });
  renderMemory();
  sizeNative();
}

function renderSystem() {
  if (!system) return;
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text("observerSummary", system.observer.error || (system.observer.enabled ? "当前项目 · 已发现 " + system.observer.sessions + " 项任务" : "已暂停"));
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text("analyzerSummary", config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接");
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
  clearTimeout(demoTimer);
  const preservedRules = demoState?.memory?.rules || [];
  demoMode = true;
  demoState = createDemoState(preservedRules);
  // Show brief listening halo before revealing drift comparison
  const pendingBackup = demoState.pendingDecision;
  demoState.pendingDecision = null;
  demoState.status = "listening";
  demoState.observation.checkingUntil = Date.now() + 4500;
  expanded = true;
  panel();
  render();

  demoTimer = setTimeout(() => {
    if (!demoMode) return;
    demoState.observation.checkingUntil = 0;
    demoState.status = "drift";
    demoState.pendingDecision = pendingBackup;
    lastAttention = "";
    render();
  }, 550);
}

function exitDemo() {
  clearTimeout(demoTimer);
  demoMode = false;
  lastAttention = "";
  panel();
  if (state && system) {
    expanded = !system.observer.enabled && !state.mission.raw;
    renderSystem();
  } else {
    render();
  }
  toast("已退出交互演示。");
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
    text("keyStorage", config.keyStorage === "keychain" ? "密钥保存在本机钥匙串中。" : "通过 HOOP_ANALYZER_API_KEY 环境变量提供密钥。");
    text("analyzerStatus", "");
    text("saveModel", start ? "连接并开始观察" : "连接并保存");
    text("modelScope", `${system.project.name} · 使用自己的密钥，本地直连检查。`);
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
      $("recentProjects").textContent = "还没有找到项目。请选择交给 Codex 工作的文件夹。";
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

async function copyGuidance(value) {
  try {
    if (window.webkit?.messageHandlers?.clipboard) await window.webkit.messageHandlers.clipboard.postMessage(value);
    else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    toast(demoMode ? "演示纠正指令已复制。" : "已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板，请展开“查看纠正内容”手动复制。");
  }
}

async function demoDecide(action, customNote, retainRule) {
  const pending = demoState.pendingDecision;
  if (!pending) return;
  const guidance = action === "ignore" ? "" : (customNote || pending.instructions?.[action] || "");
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
  if (guidance) await copyGuidance(guidance);
  if (action === "stay" && retainRule) toast("已记住这条规则并写入方向记忆。");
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
    $("customSteering").value = "";
    $("retainRuleToggle").checked = false;
    if (target.manual && payload.result.guidance) await copyGuidance(payload.result.guidance);
    else if (target.action === "stay" && target.retainRule) toast("已记住这条规则，可在“方向记忆”中查看。");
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
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成 · 输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} tokens`);
}

function renderSessions() {
  text("sessionsScope", system.project.name + (system.observer.enabled ? " · 新任务自动加入观察。" : " · 项目观察已暂停。"));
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
    p.textContent = query ? "没有匹配的任务。" : "在此项目中开始 Codex 任务后，会自动出现在这里。";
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

// Event bindings
$("statusButton").onclick = () => { expanded = !expanded; panel(); render(); };
$("collapseButton").onclick = () => { expanded = false; panel(); render(); };
$("settingsButton").onclick = () => {
  if (demoMode) { panel("memoryPanel"); return; }
  if (system) { panel("settingsPanel"); void loadSystem().catch((e) => toast(e.message)); }
};
$("memoryQuickButton").onclick = () => { expanded = true; panel("memoryPanel"); };
$("memoryEntry").onclick = () => panel("memoryPanel");
$("receiptMemoryButton").onclick = () => panel("memoryPanel");
$("startDemoButton").onclick = startDemo;
$("idleDemoButton").onclick = startDemo;
$("settingsDemoEntry").onclick = startDemo;
$("demoReplayButton").onclick = startDemo;
$("demoExitButton").onclick = exitDemo;

$("fillDefaultSteering").onclick = () => {
  const pending = activeState()?.pendingDecision;
  const defaultText = pending?.instructions?.stay || "";
  if (!defaultText) return;
  $("customSteering").value = defaultText;
  $("customSteering").focus();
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
  sizeNative();
};
$("analyzerForm").onsubmit = (event) => { event.preventDefault(); void saveModel(); };
$("quickPause").onclick = () => {
  if (demoMode) { panel("memoryPanel"); return; }
  void toggleObserver(!system.observer.enabled);
};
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
document.querySelectorAll("[data-decision]").forEach((b) => { b.onclick = () => prepareDecision(b.dataset.decision); });
$("copyAgain").onclick = () => {
  const guidance = activeState()?.lastDecision?.guidance;
  if (guidance) void copyGuidance(guidance);
};
$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try { await loadSessions(); panel("sessionsPanel"); } catch (e) { toast(e.message); }
};
$("sessionSearch").oninput = renderSessions;
$("followTasks").onclick = () => void selectSession("");

document.addEventListener("keydown", (event) => {
  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") { event.preventDefault(); return; }
  if (event.key === "Escape") {
    if (activePanel) backPanel();
    else { expanded = false; panel(); }
    render();
  }
});
document.addEventListener("toggle", sizeNative, true);
window.addEventListener("resize", sizeNative);

async function boot() {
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
        if (!demoMode) render();
      } catch {}
    };
    source.onerror = () => { connected = false; if (!demoMode) render(); };
    setInterval(() => void loadSystem().catch(() => { connected = false; if (!demoMode) render(); }), 3000);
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
