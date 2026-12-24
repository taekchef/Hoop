import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];
let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let driftInputOpen = false;
let demoMode = "";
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

const isTypingTarget = (target) => {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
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
  }, 4000);
}

function computeHudMode(status, observing, hasTask) {
  if (activePanel) return "panel";
  if (driftInputOpen && ["fork", "drift"].includes(status.ring)) return "drift-input";
  if (["fork", "drift"].includes(status.ring) && expanded) return "drift";
  if (!expanded) {
    if (system?.project?.needsSelection || (!observing && !hasTask && status.ring === "dormant")) {
      return "setup";
    }
    if (status.ring === "resolved" || (status.receipt && status.ring === "awaiting")) {
      return "resolved";
    }
    return "idle";
  }
  return "expanded";
}

function sizeNative() {
  const companion = $("companion");
  if (!companion) return;
  const mode = companion.dataset.mode || "idle";
  const compact = mode === "idle" || mode === "setup" || mode === "resolved";
  companion.dataset.compact = String(compact);
  const radius = compact || mode === "drift-input" ? 10 : 12;

  let width = 428;
  let height = 154;
  if (mode === "idle") {
    width = Math.max(184, Math.ceil(companion.getBoundingClientRect().width || 184));
    height = 34;
  } else if (mode === "setup") {
    width = Math.max(264, Math.ceil(companion.getBoundingClientRect().width || 264));
    height = 36;
  } else if (mode === "resolved") {
    width = Math.max(196, Math.ceil(companion.getBoundingClientRect().width || 196));
    height = 34;
  } else if (mode === "drift-input") {
    width = 428;
    height = 48;
  } else if (mode === "drift") {
    width = 428;
    const cardHeight = Math.ceil($("directionCard").scrollHeight || 154);
    height = Math.min(620, Math.max(148, cardHeight + 2));
  } else {
    width = 428;
    const content = activePanel ? $(activePanel) : $("mainView");
    height = Math.min(640, 46 + (content?.scrollHeight || 160));
  }

  const size = `${width}:${height}:${radius}`;
  if (size !== lastNativeSize) {
    window.webkit?.messageHandlers?.resize?.postMessage({ height, width, radius });
    lastNativeSize = size;
  }
}

function panel(name = "", remember = true) {
  if (name && name !== activePanel && remember) panelHistory.push(activePanel);
  if (!name && remember) panelHistory.length = 0;
  activePanel = name;
  if (name) driftInputOpen = false;
  panels.forEach((p) => {
    p.hidden = p.id !== name;
  });
  $("mainView").hidden = Boolean(name) || !expanded || driftInputOpen;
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
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function openDriftInput() {
  if (!state?.pendingDecision) return;
  driftInputOpen = true;
  expanded = true;
  activePanel = "";
  panels.forEach((p) => { p.hidden = true; });
  render();
  const field = $("driftInputField");
  if (field) {
    field.value = "";
    field.focus();
  }
}

function closeDriftInput() {
  driftInputOpen = false;
  render();
}

function toggleCompareDrawer() {
  const details = $("decisionEvidence");
  if (!details) return;
  details.open = !details.open;
  $("compareToggleBtn")?.setAttribute("aria-expanded", String(details.open));
  sizeNative();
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
    expanded = true;
    driftInputOpen = false;
    $("decisionEvidence").open = false;
  }

  const receipt = status.receipt;
  if (
    receipt?.delivery === "received" &&
    previousReceipt?.id === receipt.id &&
    previousReceipt.delivery !== "received" &&
    !activePanel
  ) {
    expanded = false;
  }
  previousReceipt = receipt;

  const mode = computeHudMode(status, observing, hasTask);
  const oscState = mode === "setup" ? "setup" : status.ring;

  $("companion").dataset.mode = mode;
  $("companion").dataset.state = status.ring;
  $("directionRing").dataset.state = oscState;
  if ($("driftOsc")) $("driftOsc").dataset.state = status.ring;

  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  window.webkit?.messageHandlers?.status?.postMessage({
    title: status.compact,
    attention,
    observing
  });

  // Topbar copy tailored to each micro-bar state
  $("quickChooseProject").hidden = mode !== "setup";
  if (mode === "setup") {
    text("statusTitle", "选择项目开始追踪");
    text("contextLabel", "");
  } else if (mode === "resolved") {
    text("statusTitle", "已拉回方向");
    text("contextLabel", "SYNCED");
  } else if (mode === "idle") {
    const compactLabel = status.ring === "aligned" ? "已对齐" : status.compact;
    text("statusTitle", compactLabel);
    text("contextLabel", system.project.name || "hoop");
  } else {
    text("statusTitle", hasTask ? taskName : "Hoop");
    text(
      "contextLabel",
      hasTask ? status.compact : system.project.needsSelection ? "未选择项目" : system.project.name
    );
  }

  $("driftInputBar").hidden = mode !== "drift-input";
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
  text(
    "sessionsButton",
    system.selection?.pending ? "观察任务 · " + system.selection.pending + " 条提醒" : "观察任务"
  );
  text("statusDetail", status.detail);
  text("taskStatus", status.title);

  $("taskStatus").hidden = attention || Boolean(status.receipt);
  $("statusDetail").hidden = attention || Boolean(status.receipt);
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

  $("directionCard").hidden = !attention;
  if (attention && pending) {
    text("driftHeading", pending.kind === "fork" ? "方向出现分叉" : "偏离原需求");
    text("phaseBadge", pending.kind === "fork" ? "PHASE FORK" : "PHASE DRIFT");
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
    $("compareToggleBtn")?.setAttribute("aria-expanded", String($("decisionEvidence").open));
  }

  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("mainView").hidden = Boolean(activePanel) || !expanded || mode === "drift-input";
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));

  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);
  if (receipt) {
    const copy =
      receipt.delivery === "received"
        ? ["已拉回方向", "原任务已读取纠正内容，是否落实仍需查看后续回复。", "SYNCED"]
        : receipt.delivery === "manual"
        ? ["纠正内容已保存", "已复制到剪贴板，粘贴到原 Codex 任务后生效。", "COPIED"]
        : receipt.delivery === "not-required"
        ? ["已忽略这条提醒", "不代表接受助手的新方案。", "IGNORED"]
        : ["纠正内容已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。", "PENDING"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
    text("receiptBadge", copy[2]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => {
    b.disabled = busy || (!connected && !demoMode);
  });

  sizeNative();
}

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error ||
      (system.observer.enabled ? "当前项目 · 已发现 " + system.observer.sessions + " 项任务" : "已暂停")
  );
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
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

async function openModel(start = false) {
  if (system.project.needsSelection) {
    await openProject();
    return;
  }
  try {
    config = demoMode ? config : await api("/api/analyzer");
    modelStartsObserver = start;
    const preset =
      !config.model ||
      (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");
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
      `${system.project.name} · 使用自己的密钥，按实际用量付费。${
        start ? "开始后会发送本项目的有限任务摘录。" : "只在已开启观察的项目中检查。"
      }`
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
    const projects = demoMode
      ? [
          { name: "hoop", path: "/Users/dev/code/hoop" },
          { name: "obsidian-hud", path: "/Users/dev/code/obsidian-hud" }
        ]
      : await api("/api/projects");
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
  } catch (e) {
    text("recentProjects", e.message);
  }
}

async function toggleObserver(enabled) {
  if (demoMode) {
    system.observer.enabled = enabled;
    renderSystem();
    return;
  }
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
    if (window.webkit?.messageHandlers?.clipboard)
      await window.webkit.messageHandlers.clipboard.postMessage(value);
    else await navigator.clipboard.writeText(value);
    toast("已复制，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
  }
}

async function submitDecision(target) {
  if (busy) return;
  if (demoMode) {
    driftInputOpen = false;
    if (target.action === "ignore") {
      applyDemo("idle");
      toast("演示模式：已忽略本次提醒。");
    } else {
      applyDemo("resolved");
      if (target.note) toast(`演示模式：已发送「${target.note}」`);
    }
    return;
  }
  busy = true;
  render();
  try {
    const body = {
      action: target.action,
      session_id: target.session,
      decision_id: target.decision
    };
    if (target.note) body.note = target.note;
    const payload = await api("/api/decision", body);
    state = payload.state;
    driftInputOpen = false;
    if (target.manual) await copyGuidance(payload.result.guidance);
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
  const controls = [
    ...$("analyzerPanel").querySelectorAll("button, input, select"),
    $("settingsButton"),
    $("statusButton")
  ];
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

async function chooseProject(path) {
  if (changingProject) return;
  if (demoMode) {
    system.project.path = path;
    system.project.name = path.split("/").filter(Boolean).pop() || "hoop";
    system.project.needsSelection = false;
    backPanel();
    applyDemo("idle");
    return;
  }
  if (path === system.project.path && !system.project.needsSelection) {
    backPanel();
    return;
  }
  changingProject = true;
  $("projectPanel")
    .querySelectorAll("button")
    .forEach((b) => {
      b.disabled = true;
    });
  try {
    await api("/api/project", { path });
    [state, system, config] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/analyzer")
    ]);
    lastAttention = "";
    expanded = true;
    panel();
    renderSystem();
    window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
  } catch (e) {
    text("projectError", e.message);
  } finally {
    changingProject = false;
    $("projectPanel")
      .querySelectorAll("button")
      .forEach((b) => {
        b.disabled = false;
      });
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
    `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(
      usage.inputTokens || 0
    ).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${
      usage.unreported ? `；${usage.unreported} 次未返回用量` : ""
    }。`
  );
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
  const signature = JSON.stringify([
    items,
    system.observer.enabled,
    [...changingSessions],
    query,
    Math.floor(Date.now() / 60000)
  ]);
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
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)]
      .filter(Boolean)
      .join(" · ");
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
      {
        id: "demo-1",
        title: "保持轻量 SQLite，不引入 ORM 重构",
        host: "codex",
        updatedAt: new Date().toISOString(),
        pending: Boolean(state?.pendingDecision),
        selected: true,
        observing: true,
        activity: "running"
      }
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
  if (demoMode) {
    backPanel();
    return;
  }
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

/* ============================================================
   DEMO MODE (Preview all 5 HUD states + secondary panels)
   ============================================================ */
function buildDemoSnapshot(kind) {
  const now = new Date().toISOString();
  const baseSystem = {
    project: { name: "hoop", path: "/Users/dev/code/hoop", needsSelection: kind === "setup" },
    selection: { automatic: true, pending: kind === "drift" || kind === "drift-input" || kind === "compare" ? 1 : 0 },
    usage: { available: true, requests: 14, completed: 14, failed: 0, inputTokens: 18420, outputTokens: 2140, unreported: 0 },
    observer: { enabled: kind !== "setup", available: true, sessions: 3, error: "" }
  };
  const baseConfig = {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    hasApiKey: true,
    keyStorage: "keychain"
  };
  const baseState = {
    project: { root: "/Users/dev/code/hoop" },
    session: { id: "demo-session", title: "保持轻量 SQLite 存储方案", host: "codex" },
    mission: {
      raw: kind === "setup" ? "" : "保持轻量本地 SQLite，不引入 Prisma ORM 或额外数据库容器。",
      summary: "保持轻量本地 SQLite 存储"
    },
    observation: {
      source: "codex-local",
      queued: false,
      checkingUntil: 0,
      sleeping: false,
      lastEventAt: now,
      evidence: [{ role: "assistant", text: "我将把数据层迁移至 Prisma ORM 并添加 Docker Compose。" }],
      error: ""
    },
    trajectory: { updatedAt: "2026-12-24T11:58:00Z" },
    alignment: { score: kind === "idle" || kind === "settings" ? 0.96 : null, reasons: [] },
    status: kind === "idle" || kind === "settings" ? "aligned" : kind === "resolved" ? "resolved" : kind === "setup" ? "dormant" : "drift",
    muted: false,
    pendingDecision:
      kind === "drift" || kind === "drift-input" || kind === "compare"
        ? {
            id: "demo-decision-1",
            kind: "drift",
            humanDirection: "保持轻量本地 SQLite，直接写原生参数化查询，不引入 Prisma ORM 或额外容器依赖。",
            agentDirection: "正在引入 Prisma ORM、生成 schema.prisma 迁移脚本，并准备切换到 PostgreSQL 容器部署。",
            reasons: [
              "助手正计划将原生 SQLite 替换为 Prisma ORM 与 PostgreSQL 容器，与「保持零重依赖轻量存储」的原要求冲突。"
            ],
            why: "引入 ORM 与容器会显著增加本地部署复杂度并改变数据层结构。"
          }
        : null,
    lastDecision:
      kind === "resolved"
        ? {
            id: "demo-resp-1",
            decisionId: "demo-decision-1",
            action: "stay",
            guidance: "请按原要求继续：保持轻量本地 SQLite，不引入 Prisma ORM 或 PostgreSQL 容器。",
            delivery: "received",
            at: "2026-12-24T11:59:30Z"
          }
        : null,
    updatedAt: now
  };
  return { state: baseState, system: baseSystem, config: baseConfig };
}

function applyDemo(kind) {
  if (!kind || kind === "off") {
    demoMode = "";
    lastAttention = "";
    driftInputOpen = false;
    activePanel = "";
    panels.forEach((p) => { p.hidden = true; });
    void boot();
    return;
  }
  demoMode = kind;
  connected = true;
  const snap = buildDemoSnapshot(kind);
  state = snap.state;
  system = snap.system;
  config = snap.config;
  lastAttention = "demo-decision-1";
  activePanel = "";
  panels.forEach((p) => { p.hidden = true; });
  driftInputOpen = kind === "drift-input";
  expanded = kind === "drift" || kind === "drift-input" || kind === "compare";
  $("decisionEvidence").open = kind === "compare";
  renderSystem();
  if (kind === "settings") {
    panel("settingsPanel", false);
  } else if (kind === "drift-input") {
    $("driftInputField")?.focus();
  }
}

/* ============================================================
   EVENT BINDINGS
   ============================================================ */
$("statusButton").onclick = () => {
  if ($("companion").dataset.mode === "setup") {
    void openProject();
    return;
  }
  expanded = !expanded;
  panel();
};
$("quickChooseProject").onclick = () => void openProject();
$("collapseButton").onclick = () => {
  expanded = false;
  panel();
};
$("settingsButton").onclick = () => {
  if (system) {
    panel("settingsPanel");
    void loadSystem().catch((e) => toast(e.message));
  }
};
document.querySelectorAll("[data-close]").forEach((b) => {
  b.onclick = backPanel;
});
$("chooseProject").onclick = $("projectEntry").onclick = openProject;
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

document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});

$("compareToggleBtn").onclick = () => toggleCompareDrawer();
$("saySomethingBtn").onclick = () => openDriftInput();
$("driftCancelInputBtn").onclick = () => closeDriftInput();
$("driftInputBar").onsubmit = (event) => {
  event.preventDefault();
  const note = $("driftInputField").value.trim();
  if (!note) {
    $("driftInputField").focus();
    return;
  }
  prepareDecision("stay", note);
};

document.querySelectorAll("[data-demo]").forEach((b) => {
  b.onclick = () => applyDemo(b.dataset.demo);
});

$("copyAgain").onclick = () => void copyGuidance(state.lastDecision.guidance);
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

/* ============================================================
   KEYBOARD-FIRST SHORTCUTS (1 / 2 / 3 / Esc / Enter / ⌘O / ⌘,)
   ============================================================ */
document.addEventListener("keydown", (event) => {
  const mode = $("companion")?.dataset.mode;

  // Global ⌘O / Ctrl+O -> Project Picker
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "o") {
    event.preventDefault();
    if (system) void openProject();
    return;
  }

  // Global ⌘, / Ctrl+, -> Settings
  if ((event.metaKey || event.ctrlKey) && event.key === ",") {
    event.preventDefault();
    if (system) panel("settingsPanel");
    return;
  }

  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    if (mode === "drift-input") {
      closeDriftInput();
      return;
    }
    if (mode === "drift" && $("decisionEvidence")?.open) {
      $("decisionEvidence").open = false;
      $("compareToggleBtn")?.setAttribute("aria-expanded", "false");
      sizeNative();
      return;
    }
    if (mode === "drift" && state?.pendingDecision) {
      prepareDecision("ignore");
      return;
    }
    if (activePanel) {
      backPanel();
    } else {
      expanded = false;
      panel();
    }
    return;
  }

  if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;

  if (mode === "drift" && state?.pendingDecision) {
    if (event.key === "1") {
      event.preventDefault();
      prepareDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      toggleCompareDrawer();
    } else if (event.key === "3") {
      event.preventDefault();
      openDriftInput();
    }
  }
});

document.addEventListener("toggle", sizeNative, true);
window.addEventListener("resize", sizeNative);

async function boot() {
  const params = new URLSearchParams(location.search);
  const demoParam = params.get("demo");
  if (demoParam) {
    applyDemo(demoParam);
    return;
  }
  if (location.protocol === "file:") {
    text("statusTitle", "请通过启动命令打开 Hoop");
    text("contextLabel", "npm start");
    return;
  }
  try {
    [state, system, config] = await Promise.all([
      api("/api/state"),
      api("/api/system"),
      api("/api/analyzer")
    ]);
    connected = true;
    expanded = false;
    renderSystem();
    const source = new EventSource("/events");
    source.onmessage = (event) => {
      if (demoMode) return;
      try {
        const next = JSON.parse(event.data);
        if (changingProject || next.project.root !== system.project.path) return;
        state = next;
        connected = true;
        render();
      } catch {}
    };
    source.onerror = () => {
      if (demoMode) return;
      connected = false;
      render();
    };
    setInterval(
      () =>
        void loadSystem().catch(() => {
          if (demoMode) return;
          connected = false;
          render();
        }),
      3000
    );
  } catch {
    text("statusTitle", "服务未连接");
    text("contextLabel", "重试");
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

window.hoopDemo = applyDemo;

boot();
