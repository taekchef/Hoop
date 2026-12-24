import { companionStatus } from "./status.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

export const VIEW_METRICS = {
  idle: { width: 228, height: 38, cornerRadius: 7 },
  setup: { width: 276, height: 40, cornerRadius: 7 },
  drift: { width: 440, height: 168, cornerRadius: 10 },
  "drift-input": { width: 440, height: 52, cornerRadius: 8 },
  resolved: { width: 228, height: 38, cornerRadius: 7 },
  compare: { width: 440, height: 340, cornerRadius: 10 },
  panel: { width: 440, height: 420, cornerRadius: 10 }
};

let state;
let system;
let config;
let connected = false;
let expanded = false;
let activePanel = "";
let driftInputOpen = false;
let compareOpen = false;
let busy = false;
let toastTimer;
let lastAttention = "";
let lastNativeSize = "";
let previousReceipt;
let sessions = [];
let modelStartsObserver = false;
let changingProject = false;
let demoMode = false;

const panelHistory = [];
const changingSessions = new Set();
const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");
const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function summarizeLine(value, maxLen = 28) {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  if (!clean) return "—";
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + "…" : clean;
}

function deviationDegrees(pending, status) {
  if (!pending) return 0;
  if (Number.isFinite(pending.deviationDeg)) return pending.deviationDeg;
  if (status.ring === "drift") return 18;
  if (status.ring === "fork") return 12;
  return 15;
}

function positionDriftVernier(deg) {
  // SVG scale: 0° at x=124, 5° per 32px -> 6.4px per degree, clamped inside [16, 236]
  const x = clamp(124 + deg * 6.4, 16, 236);
  const cursor = $("driftCursor");
  const tip = $("driftCursorTip");
  if (cursor) {
    cursor.setAttribute("x1", String(x));
    cursor.setAttribute("x2", String(x));
  }
  if (tip) {
    tip.setAttribute("points", `${x},2 ${x - 2.5},5.5 ${x + 2.5},5.5`);
  }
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
  }, 4000);
}

function resolveViewMode(status, attention) {
  if (activePanel) return "panel";
  if (attention) {
    if (driftInputOpen) return "drift-input";
    if (compareOpen) return "compare";
    return "drift";
  }
  if (expanded) return "panel";
  if (system?.project?.needsSelection || (!system?.observer?.enabled && !state?.mission?.raw)) {
    return "setup";
  }
  if (status?.ring === "resolved") return "resolved";
  return "idle";
}

function sizeNative(viewMode = $("companion").dataset.view || "idle") {
  const base = VIEW_METRICS[viewMode] || VIEW_METRICS.idle;
  const compact = ["idle", "setup", "resolved"].includes(viewMode);
  $("companion").dataset.compact = String(compact);

  let width = base.width;
  let height = base.height;
  const cornerRadius = base.cornerRadius;

  if (viewMode === "compare") {
    height = Math.min(620, Math.max(240, $("driftView").scrollHeight + 4));
  } else if (viewMode === "panel") {
    const content = activePanel ? $(activePanel) : $("mainView");
    height = Math.min(660, 48 + (content ? content.scrollHeight : 300));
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
  $("mainView").hidden = Boolean(name) || !expanded;
  $("settingsButton").setAttribute("aria-expanded", String(name === "settingsPanel"));
  sizeNative(resolveViewMode(state && system ? companionStatus(state, system, config, connected) : null, false));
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
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function compactCopyFor(status, viewMode) {
  if (viewMode === "resolved") {
    return { label: "已回到轨道", deg: "000°", showLock: true };
  }
  switch (status.ring) {
    case "aligned":
    case "dormant":
      return { label: "轨道正常", deg: "000°", showLock: false };
    case "listening":
      return { label: "航向检测", deg: "000°", showLock: false };
    case "paused":
      return { label: "观察暂停", deg: "---°", showLock: false };
    case "awaiting":
      return { label: "待粘贴指令", deg: "000°", showLock: false };
    default:
      return { label: connected ? "待检状态" : "连接断开", deg: "---°", showLock: false };
  }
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
    driftInputOpen = false;
    compareOpen = false;
  }
  if (!attention) {
    driftInputOpen = false;
    compareOpen = false;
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

  const viewMode = resolveViewMode(status, attention);
  const companion = $("companion");
  companion.dataset.view = viewMode;
  companion.dataset.state = status.ring;
  $("directionRing").dataset.state = status.ring;

  window.webkit?.messageHandlers?.status?.postMessage({
    title: status.compact,
    attention,
    observing
  });

  // Toggle primary surface sections
  const isCompactView = ["idle", "setup", "resolved"].includes(viewMode);
  $("compactStrip").hidden = !isCompactView;
  $("compactStatusBtn").hidden = viewMode === "setup";
  $("setupStrip").hidden = viewMode !== "setup";
  $("driftView").hidden = !["drift", "compare"].includes(viewMode);
  $("driftInputView").hidden = viewMode !== "drift-input";
  $("panelShell").hidden = viewMode !== "panel";

  // Compact Strip (IDLE / RESOLVED / SETUP)
  const compactCopy = compactCopyFor(status, viewMode);
  text("compactLabel", compactCopy.label);
  text("compactDeg", compactCopy.deg);
  $("compactLockDot").hidden = !compactCopy.showLock;
  $("compactStatusBtn").title = `${taskName || system.project.name} · ${status.title}`;
  $("compactStatusBtn").setAttribute("aria-expanded", String(viewMode === "panel"));
  text("setupStripLabel", system.project.needsSelection ? "未绑定项目" : "未启动观察");

  // DRIFT Hero Instrument & Compare Drawer
  if (attention && pending) {
    const devDeg = deviationDegrees(pending, status);
    positionDriftVernier(devDeg);
    const sign = devDeg >= 0 ? "+" : "";
    const proj = system.project.name || "hoop";
    text("driftDevReadout", `DEV ${sign}${devDeg}° · ${proj}`);
    text("difference", pending.reasons?.[0] || pending.why || pending.title);
    text("planSummary", summarizeLine(pending.humanDirection, 22));
    text("actlSummary", summarizeLine(pending.agentDirection, 22));
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    $("compareDrawer").hidden = !compareOpen;
    $("compareSwitch").setAttribute("aria-expanded", String(compareOpen));
  }

  // Expanded Panel Shell
  text("statusTitle", hasTask ? taskName : "Hoop");
  text(
    "contextLabel",
    hasTask
      ? `${status.compact} · ${system.project.name}`
      : system.project.needsSelection
        ? "未绑定项目"
        : `${system.project.name} · Codex`
  );
  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  $("statusButton").setAttribute("aria-expanded", String(expanded));
  $("mainView").hidden = Boolean(activePanel) || !expanded;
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
  text("taskHost", `${system.project.name} · ${hostName(state.session.host)}`);
  text(
    "sessionsButton",
    system.selection?.pending ? `观察任务 · ${system.selection.pending} 条提醒` : "观察任务"
  );
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = Boolean(receipt);
  $("statusDetail").hidden = Boolean(receipt);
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
  text("lastSeen", relativeTime(state.observation.lastEventAt || (hasTask && state.updatedAt)));

  $("receipt").hidden = !receipt || attention;
  $("copyAgain").hidden = !receipt?.guidance || receipt.delivery === "received";
  $("receiptGuidance").hidden = !receipt?.guidance;
  text("confirmedGuidance", receipt?.guidance);
  if (receipt) {
    const copy =
      receipt.delivery === "received"
        ? ["原任务已读取纠正内容", "送达的是你确认的完整文字，是否落实仍需查看后续回复。"]
        : receipt.delivery === "manual"
          ? ["纠正内容已保存", "粘贴到原 Codex 任务后才会生效。"]
          : receipt.delivery === "not-required"
            ? ["已忽略这条提醒", "不代表接受助手的新方案。"]
            : ["纠正内容已保存，等待原任务读取", "助手下次读取 Hoop 决定时会收到。尚未确认送达。"];
    text("receiptTitle", copy[0]);
    text("receiptDetail", copy[1]);
  }

  document.querySelectorAll("[data-decision]").forEach((b) => {
    b.disabled = busy || !connected;
  });

  sizeNative(viewMode);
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

function renderSystem() {
  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text(
    "observerSummary",
    system.observer.error ||
      (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停")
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
  if (changingProject) return;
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
    if (!demoMode) config = await api("/api/analyzer");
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
    const projects = demoMode
      ? [
          { name: "hoop", path: "/Users/pilot/workspace/Hoop" },
          { name: "avionics-core", path: "/Users/pilot/workspace/avionics-core" }
        ]
      : await api("/api/projects");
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
      $("recentProjects").textContent = "还没有找到项目。选择你准备交给 Codex 的文件夹。";
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
    sizeNative("panel");
  } catch (e) {
    text("recentProjects", e.message);
  }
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
    if (window.webkit?.messageHandlers?.clipboard) {
      await window.webkit.messageHandlers.clipboard.postMessage(value);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    }
    toast("已复制航向修正指令，粘贴到原任务后生效。");
  } catch {
    toast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
  }
}

function prepareDecision(action, note = "") {
  if (busy || !state?.pendingDecision) return;
  void submitDecision({
    action,
    note: String(note || "").trim(),
    session: state.session.id,
    decision: state.pendingDecision.id,
    manual: action !== "ignore" && state.observation.source === "codex-local"
  });
}

async function submitDecision(target) {
  if (busy) return;
  if (demoMode) {
    const nowIso = new Date().toISOString();
    const guidance =
      target.action === "ignore"
        ? ""
        : target.note ||
          (target.action === "compare"
            ? `请先比较两种方案：\n原定目标：${state.pendingDecision.humanDirection}\n当前动作：${state.pendingDecision.agentDirection}`
            : `请拉回原定航向：${state.pendingDecision.humanDirection}`);
    state.pendingDecision = null;
    state.status = "resolved";
    state.lastDecision = {
      id: "demo-response",
      decisionId: target.decision,
      action: target.action,
      guidance,
      delivery: target.action === "ignore" ? "not-required" : "received",
      at: nowIso
    };
    driftInputOpen = false;
    compareOpen = false;
    expanded = false;
    if (guidance) toast("已发出航向修正指令 · 航向已回正 000°");
    panel();
    render();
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
    compareOpen = false;
    if (target.manual && payload.result?.guidance) {
      await copyGuidance(payload.result.guidance);
    }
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

function openDriftInput() {
  if (!state?.pendingDecision) return;
  driftInputOpen = true;
  compareOpen = false;
  $("driftCommandInput").value = "";
  render();
  $("driftCommandInput").focus();
}

function closeDriftInput() {
  driftInputOpen = false;
  render();
}

function submitDriftInput() {
  const value = $("driftCommandInput").value.trim();
  if (!value) {
    $("driftCommandInput").focus();
    return;
  }
  prepareDecision("stay", value);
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
    toast("演示模式：模型配置已更新。");
    return;
  }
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
    const name = path.split("/").filter(Boolean).pop() || "hoop";
    system.project = { name, path, needsSelection: false };
    system.observer.enabled = true;
    panel();
    expanded = false;
    renderSystem();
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
    toggle.setAttribute("aria-label", `观察“${item.title}”`);
    toggle.checked = item.observing;
    toggle.disabled = changingSessions.has(item.id);
    toggle.onchange = async () => {
      if (demoMode) {
        item.observing = toggle.checked;
        renderSessions();
        return;
      }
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
    sessions = [
      {
        id: "demo-session",
        title: "仅补齐单元测试，不修改生产配置",
        host: "codex",
        updatedAt: new Date().toISOString(),
        pending: Boolean(state.pendingDecision),
        selected: true,
        observing: true,
        activity: "running",
        independent: true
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
    panel();
    render();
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

// ============================================================================
// DEMO MODE FIXTURES (?demo=idle|setup|drift|drift-input|resolved|compare|settings)
// ============================================================================
function buildDemoFixture(mode) {
  const now = new Date().toISOString();
  const baseSystem = {
    project: { name: "hoop", path: "/Users/pilot/workspace/Hoop", needsSelection: mode === "setup" },
    session: { id: "demo-1", title: "仅补齐单测", host: "codex" },
    selection: { automatic: true, pending: ["drift", "drift-input", "compare"].includes(mode) ? 1 : 0 },
    usage: { available: true, requests: 12, completed: 12, failed: 0, inputTokens: 18420, outputTokens: 2150 },
    observer: { enabled: mode !== "setup", available: true, sessions: 2, error: "" }
  };
  const baseConfig = {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    hasApiKey: true,
    keyStorage: "keychain"
  };
  const baseState = {
    project: { root: baseSystem.project.path },
    session: { id: "demo-1", title: "仅补齐单测", host: "codex" },
    mission: {
      raw: mode === "setup" ? "" : "仅补齐 tests/ 下的单元测试，不要修改生产配置文件 config.mjs。",
      summary: mode === "setup" ? "" : "仅补齐单测"
    },
    status: "aligned",
    muted: false,
    alignment: { score: 0.96, reasons: [] },
    trajectory: { summary: "补齐单元测试", updatedAt: "2026-12-24T11:58:00.000Z" },
    observation: { source: "codex-local", lastEventAt: now, checkingUntil: 0, queued: false, sleeping: false, error: "", evidence: [] },
    pendingDecision: null,
    lastDecision: null,
    updatedAt: now
  };

  if (["drift", "drift-input", "compare"].includes(mode)) {
    baseState.status = "drift";
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      deviationDeg: 18,
      title: "偏离原定目标：正在修改非测试文件",
      humanDirection: "仅补齐单测（保持 config.mjs 与生产代码不变）",
      agentDirection: "改动 config.mjs 并调整默认端口配置以适配测试",
      reasons: ["偏离原定目标：正在修改非测试文件"],
      why: "检测到助手正在修改生产配置 config.mjs，超出“仅补齐单测”的范围。"
    };
  } else if (mode === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-res-1",
      decisionId: "demo-drift-1",
      action: "stay",
      guidance: "请仅补齐单测，不要修改 config.mjs。",
      delivery: "received",
      at: now
    };
  }

  return { state: baseState, system: baseSystem, config: baseConfig };
}

// ============================================================================
// EVENT WIRING & KEYBOARD SHORTCUTS (1 / 2 / 3 / Enter / Esc)
// ============================================================================
$("compactStatusBtn").onclick = () => {
  expanded = true;
  panel();
  render();
};
$("setupInfoBtn").onclick = () => {
  expanded = true;
  panel();
  render();
};
$("compactChooseProject").onclick = () => void openProject();
$("statusButton").onclick = () => {
  expanded = !expanded;
  panel();
  render();
};
$("collapseButton").onclick = $("collapseFooterBtn").onclick = () => {
  expanded = false;
  panel();
  render();
};
$("settingsButton").onclick = () => {
  if (!system) return;
  expanded = true;
  panel("settingsPanel");
  void loadSystem().catch((e) => toast(e.message));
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
  sizeNative("panel");
};
$("analyzerForm").onsubmit = (event) => {
  event.preventDefault();
  void saveModel();
};
$("quickPause").onclick = () => void toggleObserver(!system.observer.enabled);
$("resumeTask").onclick = async () => {
  if (demoMode) {
    state.muted = false;
    render();
    return;
  }
  try {
    state = await api("/api/mute", { session_id: state.session.id, muted: false });
    render();
    toast("已继续观察此任务。");
  } catch (e) {
    toast(e.message);
  }
};
$("retryCheck").onclick = async () => {
  if (demoMode) return;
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

// Cockpit switch bank interactions
document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => prepareDecision(b.dataset.decision);
});
$("compareSwitch").onclick = () => {
  compareOpen = !compareOpen;
  render();
};
$("closeCompareBtn").onclick = () => {
  compareOpen = false;
  render();
};
$("speakSwitch").onclick = openDriftInput;
$("driftInputSubmit").onclick = submitDriftInput;
$("driftInputCancel").onclick = closeDriftInput;
$("driftCommandInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    submitDriftInput();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeDriftInput();
  }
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

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;
  const viewMode = $("companion").dataset.view;

  if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
    event.preventDefault();
    return;
  }

  if (event.key === "Escape") {
    if (driftInputOpen) {
      closeDriftInput();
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
    if (expanded) {
      expanded = false;
      panel();
      render();
      return;
    }
    return;
  }

  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

  if (viewMode === "drift" || viewMode === "compare") {
    if (event.key === "1") {
      event.preventDefault();
      prepareDecision("stay");
    } else if (event.key === "2") {
      event.preventDefault();
      compareOpen = !compareOpen;
      render();
    } else if (event.key === "3") {
      event.preventDefault();
      openDriftInput();
    }
  }
});

document.addEventListener("toggle", () => sizeNative(), true);
window.addEventListener("resize", () => sizeNative());

async function boot() {
  const params = new URLSearchParams(location.search);
  const demo = params.get("demo");
  if (demo) {
    demoMode = true;
    connected = true;
    const fixture = buildDemoFixture(demo);
    state = fixture.state;
    system = fixture.system;
    config = fixture.config;
    driftInputOpen = demo === "drift-input";
    compareOpen = demo === "compare";
    lastAttention = state.pendingDecision?.id || "";
    if (demo === "settings") {
      expanded = true;
      renderSystem();
      panel("settingsPanel");
    } else {
      renderSystem();
    }
    if (driftInputOpen) $("driftCommandInput").focus();
    return;
  }

  if (location.protocol === "file:") {
    text("compactLabel", "请用命令启动");
    text("compactDeg", "---°");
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
    text("compactLabel", "未连接服务");
    text("compactDeg", "---°");
    $("compactStatusBtn").onclick = () => {
      $("compactStatusBtn").onclick = () => {
        expanded = true;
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
