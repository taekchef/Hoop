import { companionStatus } from "../status.js";

const SAFE_SKIN_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const FALLBACK_SKIN = {
  id: "default",
  name: "默认流派 · 温润毛玻璃",
  school: "Glass · Alabaster",
  summary: "Hoop 基线温润毛玻璃浮窗，保留经典同心圆状态环与极简卡片。",
  badge: "Glass · Alabaster",
  css: "/skins/default/skin.css",
  compactSize: { width: 264, height: 60 },
  expandedWidth: 384,
  nativeGlass: { cornerRadius: 20, style: "regular" }
};

export function hostName(host) {
  return { codex: "Codex", claude: "Claude Code" }[host] || "编程助手";
}

export function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return `${minutes} 分钟前更新`;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function resolveSkin(skins, requestedId) {
  const list = Array.isArray(skins) && skins.length ? skins : [FALLBACK_SKIN];
  const requested = typeof requestedId === "string" ? requestedId.trim() : "";
  if (requested && SAFE_SKIN_ID.test(requested)) {
    const match = list.find((skin) => skin.id === requested);
    if (match) return match;
  }
  return list.find((skin) => skin.id === "default") || list[0] || FALLBACK_SKIN;
}

export async function loadSkinRenderer(manifest) {
  if (!manifest?.renderer) return null;
  try {
    const mod = await import(manifest.renderer);
    if (typeof mod.mount !== "function") {
      throw new Error(`Skin renderer ${manifest.id} missing mount() export.`);
    }
    return mod;
  } catch (error) {
    console.warn(`[Hoop] Failed to load skin renderer "${manifest?.id}":`, error);
    return null;
  }
}

export function createHoopController(options = {}) {
  const listeners = new Set();
  const panelHistory = [];
  const changingSessions = new Set();

  let state = null;
  let system = null;
  let config = null;
  let sessions = [];
  let skins = [FALLBACK_SKIN];
  let activeSkin = FALLBACK_SKIN;
  let connected = false;
  let expanded = false;
  let activePanel = "";
  let busy = false;
  let changingProject = false;
  let lastAttention = "";
  let previousReceipt = null;
  let lastNativeSize = "";
  let eventSource = null;
  let pollTimer = null;
  let keydownHandler = null;
  let destroyed = false;

  const notifyToast = (message) => {
    if (typeof options.onToast === "function") options.onToast(message);
  };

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

  function getSnapshot() {
    const status = state && system ? companionStatus(state, system, config, connected) : null;
    const attention = Boolean(status && ["fork", "drift"].includes(status.ring));
    const observing = Boolean(system?.observer?.enabled);
    const hasTask = Boolean(state?.mission?.raw);
    const modeled = Boolean(config?.mode === "model" && config?.hasApiKey);
    const taskName = state ? (state.session.title || state.mission.summary) : "";
    const receipt = status?.receipt || null;
    const compact = !activePanel && !expanded;
    return {
      state,
      system,
      config,
      status,
      connected,
      expanded,
      activePanel,
      compact,
      busy,
      sessions,
      changingSessions,
      skins,
      activeSkin,
      attention,
      observing,
      hasTask,
      modeled,
      taskName,
      receipt
    };
  }

  function emit() {
    if (destroyed) return;
    const snapshot = getSnapshot();
    if (snapshot.status) {
      window.webkit?.messageHandlers?.status?.postMessage({
        title: snapshot.status.compact,
        attention: snapshot.attention,
        observing: snapshot.observing
      });
    }
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        console.warn("[Hoop] Controller subscriber error:", error);
      }
    }
  }

  function reconcileStateTransitions() {
    if (!state || !system) return;
    const status = companionStatus(state, system, config, connected);
    const attention = ["fork", "drift"].includes(status.ring);
    const pending = state.pendingDecision;
    if (attention && pending && pending.id !== lastAttention) {
      lastAttention = pending.id;
      expanded = true;
    }
    const receipt = status.receipt;
    if (receipt?.delivery === "received" && previousReceipt?.id === receipt.id && previousReceipt.delivery !== "received" && !activePanel) {
      expanded = false;
    }
    previousReceipt = receipt;
  }

  function notifyNativeSkinConfig(manifest = activeSkin) {
    if (!manifest) return;
    window.webkit?.messageHandlers?.skinConfig?.postMessage({
      id: manifest.id,
      name: manifest.name,
      compactWidth: manifest.compactSize?.width || 264,
      compactHeight: manifest.compactSize?.height || 60,
      expandedWidth: manifest.expandedWidth || 384,
      cornerRadius: manifest.nativeGlass?.cornerRadius ?? 20,
      style: manifest.nativeGlass?.style || "regular",
      skins: skins.map((s) => ({ id: s.id, name: s.name, school: s.school }))
    });
  }

  function notifyNativeSize(contentHeight = 0) {
    const compact = !activePanel && !expanded;
    const compactWidth = activeSkin?.compactSize?.width || 264;
    const compactHeight = activeSkin?.compactSize?.height || 60;
    const expandedWidth = activeSkin?.expandedWidth || 384;
    const width = compact ? compactWidth : expandedWidth;
    const height = compact ? compactHeight : Math.min(660, Math.max(compactHeight, contentHeight));
    const cornerRadius = activeSkin?.nativeGlass?.cornerRadius ?? 20;
    const style = activeSkin?.nativeGlass?.style || "regular";
    const signature = `${width}:${height}:${cornerRadius}:${style}`;
    if (signature !== lastNativeSize) {
      window.webkit?.messageHandlers?.resize?.postMessage({ height, width, cornerRadius, style });
      lastNativeSize = signature;
    }
  }

  function openPanel(name = "", remember = true) {
    if (name && name !== activePanel && remember) panelHistory.push(activePanel);
    if (!name && remember) panelHistory.length = 0;
    activePanel = name;
    emit();
  }

  function backPanel() {
    openPanel(panelHistory.pop() || "", false);
  }

  function toggleExpanded() {
    expanded = !expanded;
    openPanel("", true);
  }

  function setExpanded(next) {
    expanded = Boolean(next);
    if (!expanded) openPanel("", true);
    else emit();
  }

  async function loadSkins(requestedId = options.initialSkinId) {
    try {
      const list = await api("/api/skins");
      if (Array.isArray(list) && list.length) {
        skins = list;
      }
    } catch {
      skins = [FALLBACK_SKIN];
    }
    activeSkin = resolveSkin(skins, requestedId);
    notifyNativeSkinConfig(activeSkin);
    return activeSkin;
  }

  async function selectSkin(skinId, { updateUrl = true } = {}) {
    const next = resolveSkin(skins, skinId);
    activeSkin = next;
    lastNativeSize = "";
    if (updateUrl && typeof history !== "undefined" && typeof location !== "undefined") {
      try {
        const url = new URL(location.href);
        if (next.id === "default") url.searchParams.delete("skin");
        else url.searchParams.set("skin", next.id);
        history.replaceState(null, "", url.toString());
      } catch {}
    }
    notifyNativeSkinConfig(next);
    emit();
    return next;
  }

  async function loadSystem() {
    if (changingProject) return;
    const next = await api("/api/system");
    if (changingProject) return;
    if (system && next.project.path !== system.project.path) {
      [state, config] = await Promise.all([api("/api/state"), api("/api/analyzer")]);
      activePanel = "";
      panelHistory.length = 0;
      expanded = !next.observer.enabled;
      lastAttention = "";
    }
    system = next;
    reconcileStateTransitions();
    emit();
    if (activePanel === "sessionsPanel") await loadSessions();
  }

  async function loadAnalyzer() {
    config = await api("/api/analyzer");
    emit();
    return config;
  }

  async function loadProjects() {
    return api("/api/projects");
  }

  async function chooseProject(projectPath) {
    if (changingProject || !system) return;
    if (projectPath === system.project.path && !system.project.needsSelection) {
      backPanel();
      return;
    }
    changingProject = true;
    emit();
    try {
      await api("/api/project", { path: projectPath });
      [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
      lastAttention = "";
      expanded = true;
      activePanel = "";
      panelHistory.length = 0;
      reconcileStateTransitions();
      window.webkit?.messageHandlers?.projectSelected?.postMessage(system.project.path);
    } finally {
      changingProject = false;
      emit();
    }
  }

  async function toggleObserver(enabled) {
    if (!system) return;
    try {
      system.observer = await api("/api/observer", { enabled });
      expanded = enabled && !state?.mission?.raw;
      activePanel = "";
      panelHistory.length = 0;
      reconcileStateTransitions();
      emit();
    } catch (error) {
      notifyToast(error.message);
      emit();
      throw error;
    }
  }

  async function copyGuidance(value) {
    try {
      if (window.webkit?.messageHandlers?.clipboard) {
        await window.webkit.messageHandlers.clipboard.postMessage(value);
      } else {
        await navigator.clipboard.writeText(value);
      }
      notifyToast("已复制，粘贴到原任务后生效。");
    } catch {
      notifyToast("未能访问剪贴板。请展开“查看纠正内容”，选中文字复制。");
    }
  }

  async function decide(action, note) {
    if (busy || !state?.pendingDecision) return;
    const manual = action !== "ignore" && state.observation.source === "codex-local";
    busy = true;
    emit();
    try {
      const body = {
        action,
        session_id: state.session.id,
        decision_id: state.pendingDecision.id,
        ...(typeof note === "string" && note.trim() ? { note: note.trim() } : {})
      };
      const payload = await api("/api/decision", body);
      state = payload.state;
      if (manual && payload.result?.guidance) await copyGuidance(payload.result.guidance);
      expanded = action !== "ignore" && state.lastDecision?.delivery !== "received";
      activePanel = "";
      panelHistory.length = 0;
      reconcileStateTransitions();
    } catch (error) {
      notifyToast(error.message);
    } finally {
      busy = false;
      emit();
    }
  }

  async function saveAnalyzer(input, startObserver = false) {
    if (busy) return;
    busy = true;
    emit();
    try {
      await api("/api/analyzer/test", input);
      config = await api("/api/analyzer", input);
      if (startObserver) await toggleObserver(true);
      else backPanel();
      await loadSystem();
      notifyToast(startObserver ? "已开始观察，回到 Codex 照常工作。" : "模型已连接。");
    } finally {
      busy = false;
      emit();
    }
  }

  async function retryCheck() {
    if (!state) return;
    try {
      const result = await api("/api/retry", { session_id: state.session.id });
      state = result.state;
      reconcileStateTransitions();
      emit();
    } catch (error) {
      notifyToast(error.message);
    }
  }

  async function resumeTask() {
    if (!state) return;
    try {
      state = await api("/api/mute", { session_id: state.session.id, muted: false });
      reconcileStateTransitions();
      emit();
      notifyToast("已继续观察此任务。");
    } catch (error) {
      notifyToast(error.message);
    }
  }

  async function loadSessions() {
    if (!system) return [];
    const project = system.project.path;
    const result = await api("/api/sessions");
    if (project !== system.project.path) return sessions;
    sessions = result;
    emit();
    return sessions;
  }

  async function selectSession(id) {
    try {
      state = await api("/api/session", { session_id: id });
      system = await api("/api/system");
      expanded = true;
      activePanel = "";
      panelHistory.length = 0;
      reconcileStateTransitions();
      emit();
    } catch (error) {
      notifyToast(error.message);
    }
  }

  async function setTaskMuted(id, muted) {
    changingSessions.add(id);
    emit();
    try {
      await api("/api/mute", { muted, session_id: id });
      state = await api("/api/state");
      reconcileStateTransitions();
      emit();
    } catch (error) {
      notifyToast(error.message);
      throw error;
    } finally {
      changingSessions.delete(id);
      await loadSessions().catch((error) => notifyToast(error.message));
    }
  }

  function handleNativeAction(action) {
    if (busy || !system) return;
    if (action === "settings") {
      openPanel("settingsPanel");
      void loadSystem().catch((error) => notifyToast(error.message));
    } else if (action === "pause") {
      void toggleObserver(!system.observer.enabled).catch(() => {});
    } else if (action === "show") {
      expanded = true;
      openPanel("", true);
    }
  }

  async function start() {
    await loadSkins(options.initialSkinId);
    [state, system, config] = await Promise.all([api("/api/state"), api("/api/system"), api("/api/analyzer")]);
    connected = true;
    expanded = !system.observer.enabled && !state.mission.raw;
    reconcileStateTransitions();
    emit();

    if (eventSource) eventSource.close();
    eventSource = new EventSource("/events");
    eventSource.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data);
        if (changingProject || !system || next.project.root !== system.project.path) return;
        state = next;
        connected = true;
        reconcileStateTransitions();
        emit();
      } catch {}
    };
    eventSource.onerror = () => {
      connected = false;
      emit();
    };

    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      void loadSystem().catch(() => {
        connected = false;
        emit();
      });
    }, 3000);

    if (!keydownHandler && typeof document !== "undefined") {
      keydownHandler = (event) => {
        if (busy && activePanel === "analyzerPanel" && event.key === "Escape") {
          event.preventDefault();
          return;
        }
        if (event.key === "Escape") {
          if (activePanel) backPanel();
          else {
            expanded = false;
            openPanel("", true);
          }
        }
      };
      document.addEventListener("keydown", keydownHandler);
    }
  }

  function destroy() {
    destroyed = true;
    eventSource?.close();
    clearInterval(pollTimer);
    if (keydownHandler && typeof document !== "undefined") {
      document.removeEventListener("keydown", keydownHandler);
    }
    listeners.clear();
  }

  return {
    api,
    subscribe(listener) {
      listeners.add(listener);
      if (state && system) listener(getSnapshot());
      return () => listeners.delete(listener);
    },
    getSnapshot,
    start,
    destroy,
    loadSkins,
    selectSkin,
    loadSystem,
    loadAnalyzer,
    loadProjects,
    chooseProject,
    toggleObserver,
    decide,
    copyGuidance,
    saveAnalyzer,
    retryCheck,
    resumeTask,
    loadSessions,
    selectSession,
    setTaskMuted,
    openPanel,
    backPanel,
    toggleExpanded,
    setExpanded,
    notifyNativeSize,
    notifyNativeSkinConfig,
    handleNativeAction,
    openProjectPicker: () => window.webkit?.messageHandlers?.projectPicker?.postMessage({}),
    quitNative: () => window.webkit?.messageHandlers?.quit?.postMessage({})
  };
}
