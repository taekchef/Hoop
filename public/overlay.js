import {
  FALLBACK_SKIN,
  createHoopController,
  hostName,
  loadSkinRenderer,
  relativeTime
} from "./core/controller.js";

const $ = (id) => document.getElementById(id);
const panels = [...document.querySelectorAll(".panel")];

let toastTimer;
let modelStartsObserver = false;
let mountedSkinId = "";
let skinInstance = null;
let lastRenderedSkinId = "";
let lastAttentionId = "";

const text = (id, value) => {
  const el = $(id);
  if (el) el.textContent = value || "";
};

function toast(message) {
  text("toast", message);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4000);
}

const initialSkinId = new URLSearchParams(location.search).get("skin") || "default";
const controller = createHoopController({ initialSkinId, onToast: toast });

function applySkinCss(skin) {
  const link = $("skinStylesheet");
  if (link && skin?.css && link.getAttribute("href") !== skin.css) {
    link.setAttribute("href", skin.css);
  }
  const companion = $("companion");
  companion.dataset.skin = skin?.id || "default";
  companion.style.width = "";
}

function unmountCustomSkin() {
  if (skinInstance) {
    try {
      skinInstance.destroy?.();
    } catch {}
    skinInstance = null;
  }
  mountedSkinId = "";
  $("skinMount").hidden = true;
  $("skinMount").replaceChildren();
  $("defaultTopbar").hidden = false;
}

async function ensureSkinMounted(skin) {
  const target = skin || FALLBACK_SKIN;
  applySkinCss(target);

  if (!target.renderer) {
    unmountCustomSkin();
    return;
  }
  if (mountedSkinId === target.id && skinInstance) return;

  unmountCustomSkin();
  try {
    const mod = await loadSkinRenderer(target);
    if (!mod) throw new Error(`皮肤 ${target.id} 渲染器不可用`);
    skinInstance = mod.mount({
      container: $("skinMount"),
      controller,
      manifest: target,
      preview: false
    });
    mountedSkinId = target.id;
  } catch (error) {
    console.warn("[Hoop] Skin mount error, falling back to default:", error);
    unmountCustomSkin();
    if (target.id !== "default") {
      toast(`皮肤「${target.name || target.id}」加载异常，已自动回退到默认皮肤。`);
      await controller.selectSkin("default");
    }
  }
}

function sizeNative(snapshot) {
  const activePanel = snapshot?.activePanel || "";
  const compact = snapshot ? snapshot.compact : true;
  const companion = $("companion");
  companion.dataset.compact = String(compact);
  const usingCustom = Boolean(skinInstance && !activePanel);
  const content = activePanel ? $(activePanel) : usingCustom ? $("skinMount") : $("mainView");
  const contentHeight = usingCustom
    ? Math.max(content.scrollHeight, snapshot?.activeSkin?.compactSize?.height || 60)
    : 81 + content.scrollHeight;
  controller.notifyNativeSize(contentHeight);
}

function renderSkinSelect(snapshot) {
  const select = $("skinSelect");
  if (!select) return;
  const skins = snapshot.skins || [FALLBACK_SKIN];
  const signature = skins.map((s) => s.id).join(",");
  if (select.dataset.signature !== signature) {
    select.dataset.signature = signature;
    select.replaceChildren();
    for (const skin of skins) {
      const option = document.createElement("option");
      option.value = skin.id;
      option.textContent = skin.name;
      select.append(option);
    }
  }
  select.value = snapshot.activeSkin?.id || "default";
  text("skinSummary", snapshot.activeSkin?.name || FALLBACK_SKIN.name);
}

function renderUsage(system) {
  const usage = system.usage || {};
  if (usage.available === false) {
    text("usageDetails", usage.error);
    return;
  }
  text("usageDetails", `${usage.completed || 0} 次完成 · ${usage.failed || 0} 次未完成。已报告用量：输入 ${(usage.inputTokens || 0).toLocaleString()} / 输出 ${(usage.outputTokens || 0).toLocaleString()} 词元${usage.unreported ? `；${usage.unreported} 次未返回用量` : ""}。`);
}

function renderSessions(snapshot) {
  const { system, sessions, changingSessions } = snapshot;
  if (!system) return;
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
    const title = document.createElement("strong");
    title.textContent = item.title;
    const small = document.createElement("small");
    const activity = !item.observing || !system.observer.enabled ? "已暂停" : item.pending ? "有一条提醒" : item.activity === "running" ? "正在工作" : item.activity === "idle" ? "等待新消息" : "最近无更新";
    small.textContent = [item.selected ? "当前查看" : "", activity, relativeTime(item.updatedAt)].filter(Boolean).join(" · ");
    button.append(title, small);
    button.setAttribute("aria-pressed", String(item.selected));
    button.onclick = () => void controller.selectSession(item.id);

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", `观察“${item.title}”`);
    toggle.checked = item.observing;
    toggle.disabled = changingSessions.has(item.id);
    toggle.onchange = async () => {
      toggle.disabled = true;
      try {
        await controller.setTaskMuted(item.id, !toggle.checked);
      } catch {
        delete list.dataset.signature;
      }
    };
    row.append(button, toggle);
    list.append(row);
  }
  sizeNative(snapshot);
}

function renderDefaultShell(snapshot) {
  const { state, system, config, status, connected, expanded, activePanel, busy, attention, observing, hasTask, modeled, taskName, receipt } = snapshot;
  const independent = state.observation.source === "codex-local";
  const pending = state.pendingDecision;

  $("directionRing").dataset.state = status.ring;
  $("companion").dataset.state = status.ring;
  $("statusButton").title = `${taskName || system.project.name} · ${status.title}`;
  text("contextLabel", hasTask ? status.compact : system.project.needsSelection ? "连接 Codex" : `${system.project.name} · Codex`);
  $("setupView").hidden = observing || hasTask;
  $("taskView").hidden = !observing && !hasTask;
  text("setupProject", system.project.needsSelection ? "选择项目" : system.project.name);
  text("setupModelSummary", modeled ? config.model : "连接模型");
  text("startObserver", !system.observer.available ? "请先在 Codex 中开始一个任务" : system.project.needsSelection ? "选择工作项目" : modeled ? "开始观察此项目" : "连接模型并开始");
  text("taskHost", `${system.project.name} · ${hostName(state.session.host)}`);
  text("sessionsButton", system.selection?.pending ? `观察任务 · ${system.selection.pending} 条提醒` : "观察任务");
  text("statusDetail", status.detail);
  text("taskStatus", status.title);
  $("taskStatus").hidden = attention || Boolean(receipt);
  $("statusDetail").hidden = attention || Boolean(receipt);
  $("connectModel").hidden = !observing || modeled || attention;
  $("retryCheck").hidden = !observing || state.muted || !modeled || !independent || status.ring !== "unknown" || !state.observation.evidence.some((e) => e.role === "assistant");
  $("resumeTask").hidden = !observing || !state.muted;
  text("quickPause", observing ? "暂停观察" : "继续观察");
  $("directionCard").hidden = !attention;
  if (attention && pending) {
    text("humanDirection", pending.humanDirection);
    text("agentDirection", pending.agentDirection);
    text("difference", pending.reasons?.[0] || pending.why);
    if (pending.id !== lastAttentionId) {
      lastAttentionId = pending.id;
      $("decisionEvidence").open = true;
    }
  }
  text("statusTitle", hasTask ? taskName : "Hoop");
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

  text("projectSummary", system.project.needsSelection ? "选择项目" : system.project.name);
  $("observerToggle").checked = system.observer.enabled;
  text("observerSummary", system.observer.error || (system.observer.enabled ? `当前项目 · 已发现 ${system.observer.sessions} 项任务` : "已暂停"));
  $("startObserver").disabled = !system.observer.available;
  if (!system.observer.available) text("startObserver", "未找到本机 Codex 任务目录");
  text("analyzerSummary", config?.mode === "model" ? config.model + (config.hasApiKey ? "" : " · 缺少密钥") : "尚未连接");
  text("usageSummary", system.usage?.available === false ? "用量统计不可用" : `今日检查 ${system.usage?.requests || 0} 次`);
  renderUsage(system);
  renderSkinSelect(snapshot);
  if (activePanel === "sessionsPanel") renderSessions(snapshot);
}

async function renderSnapshot(snapshot) {
  if (!snapshot?.state || !snapshot?.system) return;
  const activeSkin = snapshot.activeSkin || FALLBACK_SKIN;
  if (activeSkin.id !== lastRenderedSkinId) {
    lastRenderedSkinId = activeSkin.id;
    await ensureSkinMounted(activeSkin);
  }

  panels.forEach((p) => { p.hidden = p.id !== snapshot.activePanel; });
  $("settingsButton").setAttribute("aria-expanded", String(snapshot.activePanel === "settingsPanel"));

  renderDefaultShell(snapshot);

  const showCustom = Boolean(skinInstance && !snapshot.activePanel);
  $("skinMount").hidden = !showCustom;
  $("defaultTopbar").hidden = showCustom;
  $("mainView").hidden = showCustom || Boolean(snapshot.activePanel) || !snapshot.expanded;

  if (showCustom) {
    try {
      skinInstance.update(snapshot);
    } catch (error) {
      console.warn("[Hoop] Skin render error, falling back to default:", error);
      unmountCustomSkin();
      $("mainView").hidden = Boolean(snapshot.activePanel) || !snapshot.expanded;
      toast("当前皮肤渲染异常，已自动回退到默认皮肤。");
      void controller.selectSkin("default");
    }
  }

  sizeNative(snapshot);
}

async function openModel(start = false) {
  const snap = controller.getSnapshot();
  if (snap.system?.project?.needsSelection) {
    await openProject();
    return;
  }
  try {
    const config = await controller.loadAnalyzer();
    modelStartsObserver = start;
    const preset = !config.model || (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");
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
    text("modelScope", `${snap.system.project.name} · 使用自己的密钥，按实际用量付费。${start ? "开始后会发送本项目的有限任务摘录。" : "只在已开启观察的项目中检查。"}`);
    controller.openPanel("analyzerPanel");
  } catch (e) {
    toast(e.message);
  }
}

async function openProject() {
  const snap = controller.getSnapshot();
  if (!snap.system) return;
  $("projectPath").value = snap.system.project.path;
  text("projectError", "");
  $("nativePicker").hidden = !window.webkit?.messageHandlers?.projectPicker;
  controller.openPanel("projectPanel");
  $("recentProjects").textContent = "正在查找最近的 Codex 项目…";
  try {
    const projects = await controller.loadProjects();
    $("recentProjects").replaceChildren();
    for (const project of projects) {
      const button = document.createElement("button");
      button.className = "project-choice";
      const title = document.createElement("strong");
      title.textContent = project.name;
      const detail = document.createElement("small");
      detail.textContent = project.path;
      button.append(title, detail);
      button.onclick = () => void handleChooseProject(project.path);
      $("recentProjects").append(button);
    }
    if (!projects.length) {
      $("recentProjects").textContent = "还没有找到项目。选择你准备交给 Codex 的文件夹。";
      $("projectPathDetails").open = !window.webkit?.messageHandlers?.projectPicker;
    }
    sizeNative(controller.getSnapshot());
  } catch (e) {
    text("recentProjects", e.message);
  }
}

async function handleChooseProject(projectPath) {
  $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = true; });
  try {
    await controller.chooseProject(projectPath);
  } catch (e) {
    text("projectError", e.message);
  } finally {
    $("projectPanel").querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
}

async function saveModel() {
  if (!$("analyzerForm").reportValidity() || controller.getSnapshot().busy) return;
  const controls = [...$("analyzerPanel").querySelectorAll("button, input, select"), $("settingsButton"), $("statusButton")];
  controls.forEach((control) => { control.disabled = true; });
  text("analyzerStatus", "正在验证连接…");
  try {
    const input = {
      mode: "model",
      endpoint: $("analyzerEndpoint").value.trim(),
      model: $("analyzerModel").value.trim(),
      apiKey: $("analyzerKey").value.trim()
    };
    await controller.saveAnalyzer(input, modelStartsObserver);
    $("analyzerKey").value = "";
  } catch (e) {
    text("analyzerStatus", e.message);
  } finally {
    controls.forEach((control) => { control.disabled = false; });
  }
}

$("statusButton").onclick = () => controller.toggleExpanded();
$("collapseButton").onclick = () => controller.setExpanded(false);
$("settingsButton").onclick = () => {
  if (controller.getSnapshot().system) {
    controller.openPanel("settingsPanel");
    void controller.loadSystem().catch((e) => toast(e.message));
  }
};
document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = () => controller.backPanel(); });
$("chooseProject").onclick = $("projectEntry").onclick = () => void openProject();
$("projectForm").onsubmit = (event) => { event.preventDefault(); void handleChooseProject($("projectPath").value.trim()); };
$("nativePicker").onclick = () => controller.openProjectPicker();
$("quitNative").hidden = !window.webkit?.messageHandlers?.quit;
$("quitNative").onclick = () => controller.quitNative();
$("startObserver").onclick = () => {
  const snap = controller.getSnapshot();
  if (snap.system?.project?.needsSelection) void openProject();
  else if (snap.modeled) void controller.toggleObserver(true).catch(() => {});
  else void openModel(true);
};
$("observerToggle").onchange = (event) => {
  void controller.toggleObserver(event.target.checked).catch(() => {});
};
$("analyzerEntry").onclick = $("connectModel").onclick = $("setupModel").onclick = () => void openModel();
$("modelProvider").onchange = () => {
  const preset = $("modelProvider").value === "deepseek";
  $("customModel").hidden = preset;
  $("keyHelp").hidden = !preset;
  $("analyzerEndpoint").value = preset ? "https://api.deepseek.com" : "";
  $("analyzerModel").value = preset ? "deepseek-v4-flash" : "";
  $("analyzerKey").value = "";
  text("analyzerStatus", "");
  sizeNative(controller.getSnapshot());
};
$("analyzerForm").onsubmit = (event) => { event.preventDefault(); void saveModel(); };
$("quickPause").onclick = () => {
  const snap = controller.getSnapshot();
  if (snap.system) void controller.toggleObserver(!snap.system.observer.enabled).catch(() => {});
};
$("resumeTask").onclick = () => void controller.resumeTask();
$("retryCheck").onclick = async () => {
  $("retryCheck").disabled = true;
  try { await controller.retryCheck(); }
  finally { $("retryCheck").disabled = false; }
};
document.querySelectorAll("[data-decision]").forEach((b) => {
  b.onclick = () => void controller.decide(b.dataset.decision);
});
$("copyAgain").onclick = () => {
  const guidance = controller.getSnapshot().state?.lastDecision?.guidance;
  if (guidance) void controller.copyGuidance(guidance);
};
$("sessionsButton").onclick = $("tasksEntry").onclick = async () => {
  $("sessionSearch").value = "";
  try {
    await controller.loadSessions();
    controller.openPanel("sessionsPanel");
  } catch (e) {
    toast(e.message);
  }
};
$("sessionSearch").oninput = () => renderSessions(controller.getSnapshot());
$("followTasks").onclick = () => void controller.selectSession("");
$("skinSelect").onchange = (event) => void controller.selectSkin(event.target.value);

document.addEventListener("toggle", () => sizeNative(controller.getSnapshot()), true);
window.addEventListener("resize", () => sizeNative(controller.getSnapshot()));

window.hoopChooseProject = (projectPath) => void handleChooseProject(projectPath);
window.hoopNativeAction = (action) => controller.handleNativeAction(action);
window.hoopSelectSkin = (skinId) => void controller.selectSkin(skinId);

controller.subscribe((snapshot) => {
  void renderSnapshot(snapshot);
});

async function boot() {
  if (location.protocol === "file:") {
    text("statusTitle", "请通过启动命令打开 Hoop");
    text("contextLabel", "在项目文件夹运行 npm start");
    return;
  }
  try {
    await controller.start();
  } catch {
    text("statusTitle", "Hoop 服务未连接");
    text("contextLabel", "点击重试连接");
    $("statusButton").onclick = () => {
      $("statusButton").onclick = () => controller.toggleExpanded();
      void boot();
    };
  }
}

boot();
