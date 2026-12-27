import { companionStatus } from "./status.js";
import { FALLBACK_SKIN, loadSkinRenderer } from "./core/controller.js";
import { COMPETING_DESIGNS, STATE_LABELS, resolveDesignScreenshot } from "./competing-designs.js";

const $ = (id) => document.getElementById(id);

let skins = [FALLBACK_SKIN];
let selectedState = "drift";
let density = "expanded";
let viewMode = "all";
let activeSavedSkin = (() => {
  try { return localStorage.getItem("hoop.selectedSkin") || "default"; }
  catch { return "default"; }
})();

let liveState = null;
let liveSystem = null;
let liveConfig = null;
let liveConnected = false;
let toastTimer;

const mountedSkins = new Map();
const loadedCss = new Set();

function showToast(message) {
  const el = $("galleryToast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

function ensureStylesheet(href) {
  if (!href || loadedCss.has(href)) return;
  loadedCss.add(href);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
}

function buildFixtureSnapshot(stateKey, isCompact) {
  const now = Date.now();
  const isoNow = new Date(now).toISOString();
  const baseSystem = {
    project: { name: "Hoop", path: "/workspace/Hoop", needsSelection: false },
    observer: { enabled: true, available: true, error: "", sessions: 2 },
    selection: { automatic: true, pending: stateKey.startsWith("drift") ? 1 : 0 },
    usage: { available: true, requests: 6, completed: 6, failed: 0, inputTokens: 12800, outputTokens: 2400 }
  };
  const baseConfig = { mode: "model", hasApiKey: true, model: "deepseek-v4-flash", endpoint: "https://api.deepseek.com" };
  const baseState = {
    project: { name: "Hoop", root: "/workspace/Hoop" },
    session: { id: "demo-1", title: "重构桌面浮窗布局", host: "codex" },
    mission: { raw: "保持极简排版，不要多余侧边栏", summary: "保持极简排版，不要多余侧边栏", constraints: ["不要多余侧边栏"] },
    trajectory: { summary: "保持现有极简结构", updatedAt: new Date(now - 5000).toISOString() },
    alignment: { score: 0.94 },
    observation: { source: "codex-local", activity: "running", lastEventAt: isoNow, checkingUntil: 0, queued: false, sleeping: false, evidence: [] },
    status: "aligned",
    muted: false,
    pendingDecision: null,
    lastDecision: null,
    updatedAt: isoNow
  };

  let inputOpen = false;
  let draftNote = "";

  if (stateKey === "setup") {
    baseSystem.observer.enabled = false;
    baseSystem.project.needsSelection = true;
    baseState.mission.raw = "";
    baseState.mission.summary = "";
    baseState.session.title = "";
    baseState.alignment.score = null;
    baseState.status = "dormant";
  } else if (stateKey === "idle") {
    baseState.status = "aligned";
    baseState.alignment.score = 0.96;
  } else if (stateKey === "thinking") {
    baseState.status = "listening";
    baseState.observation.checkingUntil = now + 60_000;
  } else if (stateKey === "drift" || stateKey === "drift-input") {
    baseState.status = "drift";
    baseState.pendingDecision = {
      id: "demo-drift-1",
      kind: "drift",
      humanDirection: "保持极简排版，不要多余侧边栏",
      agentDirection: "已添加三栏导航与数据概览卡片",
      reasons: ["助手引入了你明确排除的多栏导航与数据概览面板。"],
      why: "与原始极简布局约束冲突"
    };
    if (stateKey === "drift-input") {
      inputOpen = true;
      draftNote = "请移除侧边栏，保留单列居中排版。";
    }
  } else if (stateKey === "resolved") {
    baseState.status = "resolved";
    baseState.lastDecision = {
      id: "demo-drift-1",
      action: "stay",
      at: isoNow,
      delivery: "received",
      guidance: "请保持极简排版，不要添加多余侧边栏。"
    };
  }

  const status = companionStatus(baseState, baseSystem, baseConfig, true, now);
  const attention = ["fork", "drift"].includes(status.ring);

  return {
    state: baseState,
    system: baseSystem,
    config: baseConfig,
    status,
    connected: true,
    expanded: !isCompact,
    activePanel: "",
    compact: isCompact,
    busy: false,
    attention,
    observing: baseSystem.observer.enabled,
    hasTask: Boolean(baseState.mission.raw),
    modeled: true,
    taskName: baseState.session.title || baseState.mission.summary,
    receipt: status.receipt,
    inputOpen,
    draftNote
  };
}

function getCurrentSnapshot() {
  const isCompact = density === "compact";
  if (selectedState === "live" && liveState && liveSystem) {
    const status = companionStatus(liveState, liveSystem, liveConfig, liveConnected);
    const attention = ["fork", "drift"].includes(status.ring);
    return {
      state: liveState,
      system: liveSystem,
      config: liveConfig,
      status,
      connected: liveConnected,
      expanded: !isCompact,
      activePanel: "",
      compact: isCompact,
      busy: false,
      attention,
      observing: Boolean(liveSystem.observer?.enabled),
      hasTask: Boolean(liveState.mission?.raw),
      modeled: Boolean(liveConfig?.mode === "model" && liveConfig?.hasApiKey),
      taskName: liveState.session.title || liveState.mission.summary,
      receipt: status.receipt,
      inputOpen: false,
      draftNote: ""
    };
  }
  return buildFixtureSnapshot(selectedState === "live" ? "idle" : selectedState, isCompact);
}

function mapLiveRingToScreenshotState(snapshot) {
  if (selectedState !== "live") return selectedState;
  if (!snapshot?.status) return "idle";
  const ring = snapshot.status.ring;
  if (!snapshot.observing && !snapshot.hasTask) return "setup";
  if (ring === "drift" || ring === "fork") return "drift";
  if (ring === "listening") return "thinking";
  if (ring === "resolved" || ring === "awaiting") return "resolved";
  return "idle";
}

function mountDefaultFallbackSkin({ container, controller }) {
  const root = document.createElement("div");
  root.className = "skin-default skin-default-card";
  let draftNote = "";

  function update(snapshot) {
    if (!snapshot?.status) return;
    const { state, status, compact, attention, observing, hasTask, receipt } = snapshot;
    const isSetup = !observing && !hasTask;
    const pending = state?.pendingDecision;
    root.dataset.compact = String(compact);
    root.dataset.state = status.ring;

    const head = document.createElement("div");
    head.className = "skin-default-head";

    const orb = document.createElement("div");
    orb.className = "skin-default-orb";
    orb.dataset.state = status.ring;
    orb.innerHTML = '<div class="skin-default-ring"><span class="skin-default-dot"></span></div>';

    const titleCol = document.createElement("div");
    titleCol.style.minWidth = "0";
    titleCol.style.flex = "1";

    const titleRow = document.createElement("div");
    titleRow.className = "skin-default-title-row";
    const title = document.createElement("span");
    title.className = "skin-default-title";
    title.textContent = attention ? "有一处方向差异" : isSetup ? "连接 Codex" : (status.compact || "Hoop");
    const tag = document.createElement("span");
    tag.className = "skin-default-tag";
    tag.textContent = attention ? "DIFF · 01" : isSetup ? "SETUP" : status.ring.toUpperCase();
    titleRow.append(title, tag);

    const sub = document.createElement("div");
    sub.className = "skin-default-sub";
    sub.textContent = snapshot.taskName || snapshot.system?.project?.name || "等待 Codex 任务";
    titleCol.append(titleRow, sub);

    head.append(orb, titleCol);
    head.onclick = () => controller?.toggleExpanded?.();

    root.replaceChildren(head);

    if (!compact) {
      const body = document.createElement("div");
      body.className = "skin-default-body";
      if (attention && pending) {
        const q1 = document.createElement("div");
        q1.className = "skin-default-quote";
        q1.innerHTML = '<span class="skin-default-quote-label">你的要求</span>';
        const p1 = document.createElement("p");
        p1.textContent = `「${pending.humanDirection}」`;
        q1.append(p1);

        const q2 = document.createElement("div");
        q2.className = "skin-default-quote is-agent";
        q2.innerHTML = '<span class="skin-default-quote-label">助手的回复</span>';
        const p2 = document.createElement("p");
        p2.textContent = `「${pending.agentDirection}」`;
        q2.append(p2);

        body.append(q1, q2);

        if (snapshot.inputOpen || draftNote) {
          const input = document.createElement("textarea");
          input.className = "skin-default-note";
          input.rows = 2;
          input.placeholder = "补充你的纠偏文字…";
          input.value = draftNote || snapshot.draftNote || "";
          input.oninput = (e) => { draftNote = e.target.value; };
          body.append(input);
        }

        const actions = document.createElement("div");
        actions.className = "skin-default-actions";
        const stay = document.createElement("button");
        stay.type = "button";
        stay.className = "skin-default-btn";
        stay.textContent = "保持原方向";
        stay.onclick = () => controller?.decide?.("stay", draftNote || snapshot.draftNote || "");

        const compare = document.createElement("button");
        compare.type = "button";
        compare.className = "skin-default-btn is-primary";
        compare.textContent = "先比较两种方案";
        compare.onclick = () => controller?.decide?.("compare", draftNote || snapshot.draftNote || "");

        actions.append(stay, compare);
        body.append(actions);
      } else {
        const meta = document.createElement("div");
        meta.className = "skin-default-meta";
        meta.textContent = isSetup
          ? "选择正在 Codex 中使用的工作项目，并连接检查模型以开启方向对照。"
          : receipt
            ? `${status.title}：${status.detail}`
            : (status.detail || status.title);
        body.append(meta);
      }
      root.append(body);
    }
  }

  container.replaceChildren(root);
  return {
    update,
    destroy() { root.remove(); }
  };
}

function createPreviewController(skin) {
  return {
    toggleExpanded() {
      density = density === "compact" ? "expanded" : "compact";
      syncToolbar();
      renderAll();
    },
    decide(action) {
      const label = { stay: "保持原方向", compare: "先比较两种方案", ignore: "这次忽略" }[action] || action;
      if (selectedState !== "live") {
        selectedState = "resolved";
        syncToolbar();
        renderAll();
      }
      showToast(`已在「${skin.name}」模拟触发：${label}`);
    },
    copyGuidance() {
      showToast("已模拟复制纠正内容。");
    },
    openPanel() {
      window.open(`/?skin=${encodeURIComponent(skin.id)}`, "_blank", "noopener");
    }
  };
}

async function buildSkinsGrid() {
  const grid = $("skinsGrid");
  grid.replaceChildren();
  for (const instance of mountedSkins.values()) {
    try { instance.destroy?.(); } catch {}
  }
  mountedSkins.clear();

  for (const skin of skins) {
    ensureStylesheet(skin.css);

    const card = document.createElement("article");
    card.className = "stage-card";
    card.dataset.skinId = skin.id;

    const head = document.createElement("div");
    head.className = "stage-head";

    const meta = document.createElement("div");
    meta.className = "stage-meta";
    const name = document.createElement("span");
    name.className = "stage-name";
    name.textContent = skin.name;
    const schoolPill = document.createElement("span");
    schoolPill.className = "stage-pill";
    schoolPill.textContent = skin.badge || skin.school;
    const sizePill = document.createElement("span");
    sizePill.className = "stage-pill";
    sizePill.textContent = `${skin.compactSize.width}×${skin.compactSize.height} → ${skin.expandedWidth}px`;
    meta.append(name, schoolPill, sizePill);

    const actions = document.createElement("div");
    actions.className = "stage-actions";

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "stage-btn" + (activeSavedSkin === skin.id ? " is-active" : "");
    applyBtn.textContent = activeSavedSkin === skin.id ? "当前皮肤" : "设为当前皮肤";
    applyBtn.onclick = () => {
      activeSavedSkin = skin.id;
      try { localStorage.setItem("hoop.selectedSkin", skin.id); } catch {}
      document.querySelectorAll(".stage-card .stage-btn[data-apply]").forEach((btn) => {
        const isMe = btn.dataset.apply === skin.id;
        btn.classList.toggle("is-active", isMe);
        btn.textContent = isMe ? "当前皮肤" : "设为当前皮肤";
      });
      showToast(`已将「${skin.name}」设为默认对比皮肤。`);
    };
    applyBtn.dataset.apply = skin.id;

    const openLink = document.createElement("a");
    openLink.className = "stage-btn";
    openLink.href = `/?skin=${encodeURIComponent(skin.id)}`;
    openLink.target = "_blank";
    openLink.rel = "noopener";
    openLink.textContent = "打开实机 ↗";

    actions.append(applyBtn, openLink);
    head.append(meta, actions);

    const stage = document.createElement("div");
    stage.className = "wallpaper-stage";
    stage.dataset.density = density;

    const mountBox = document.createElement("div");
    mountBox.className = "skin-mount-box";
    stage.append(mountBox);

    card.append(head, stage);
    grid.append(card);

    const previewController = createPreviewController(skin);
    try {
      const mod = skin.renderer ? await loadSkinRenderer(skin) : null;
      const instance = mod
        ? mod.mount({ container: mountBox, controller: previewController, manifest: skin, preview: true })
        : mountDefaultFallbackSkin({ container: mountBox, controller: previewController, manifest: skin });
      mountedSkins.set(skin.id, { instance, stage });
    } catch (error) {
      console.warn(`[Hoop Gallery] Skin "${skin.id}" failed to mount, falling back:`, error);
      const instance = mountDefaultFallbackSkin({ container: mountBox, controller: previewController, manifest: skin });
      mountedSkins.set(skin.id, { instance, stage });
    }
  }

  $("skinCountMeta").textContent = `已注册 ${skins.length} 套可交互皮肤`;
  $("liveSummary").textContent = `实时状态 · ${skins.length} 个交互流派 + ${COMPETING_DESIGNS.length} 强实拍`;
}

function renderCompetingMatrix(screenshotState) {
  const grid = $("competingGrid");
  const stateLabel = STATE_LABELS[screenshotState] || screenshotState;
  $("competingStateMeta").textContent = `当前对照状态：${stateLabel} (${screenshotState})`;

  grid.replaceChildren();
  for (const design of COMPETING_DESIGNS) {
    const resolved = resolveDesignScreenshot(design, screenshotState);

    const card = document.createElement("article");
    card.className = "pr-card";
    card.dataset.pr = String(design.prNumber);

    const head = document.createElement("div");
    head.className = "pr-card-head";

    const titleCol = document.createElement("div");
    titleCol.className = "pr-title-col";
    const codeRow = document.createElement("div");
    codeRow.className = "pr-code-row";
    const code = document.createElement("span");
    code.className = "pr-code";
    code.textContent = design.code;
    const dim = document.createElement("span");
    dim.className = "pr-dim";
    dim.textContent = design.dimensions;
    codeRow.append(code, dim);

    const name = document.createElement("h3");
    name.className = "pr-name";
    name.textContent = design.name;
    titleCol.append(codeRow, name);

    const prLink = document.createElement("a");
    prLink.className = "pr-link";
    prLink.href = design.prUrl;
    prLink.target = "_blank";
    prLink.rel = "noopener noreferrer";
    prLink.textContent = `PR #${design.prNumber} ↗`;

    head.append(titleCol, prLink);

    const media = document.createElement("div");
    media.className = "pr-media";

    const badge = document.createElement("span");
    badge.className = "pr-state-badge" + (resolved.isFallback ? " is-fallback" : "");
    badge.textContent = resolved.isFallback
      ? `回退显示 · ${STATE_LABELS[resolved.actualState] || resolved.actualState}`
      : `${STATE_LABELS[resolved.actualState] || resolved.actualState} · 2×`;

    const img = document.createElement("img");
    img.src = resolved.url;
    img.alt = `${design.code} ${design.name} (${resolved.actualState})`;
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = () => {
      img.remove();
      const fallback = document.createElement("div");
      fallback.className = "pr-offline-fallback";
      fallback.innerHTML = `<strong>${design.code} · ${design.name}</strong><span>离线或远程截图加载失败，可点击右上角 PR #${design.prNumber} 查看原图。</span>`;
      media.append(fallback);
    };

    media.append(img, badge);

    const foot = document.createElement("div");
    foot.className = "pr-card-foot";
    const aesthetic = document.createElement("p");
    aesthetic.className = "pr-aesthetic";
    aesthetic.textContent = design.aesthetic;

    const footBar = document.createElement("div");
    footBar.className = "pr-foot-bar";
    const schoolTag = document.createElement("span");
    schoolTag.className = "pr-school-tag";
    schoolTag.textContent = design.school;
    footBar.append(schoolTag);

    if (design.liveSkinId) {
      const tryLive = document.createElement("a");
      tryLive.className = "pr-try-live";
      tryLive.href = `/?skin=${encodeURIComponent(design.liveSkinId)}`;
      tryLive.target = "_blank";
      tryLive.rel = "noopener";
      tryLive.textContent = "体验内置交互皮肤 →";
      footBar.append(tryLive);
    }

    foot.append(aesthetic, footBar);
    card.append(head, media, foot);
    grid.append(card);
  }
}

function renderAll() {
  const snapshot = getCurrentSnapshot();
  for (const [id, entry] of mountedSkins.entries()) {
    entry.stage.dataset.density = density;
    try {
      entry.instance.update(snapshot);
    } catch (error) {
      console.warn(`[Hoop Gallery] Skin "${id}" update error:`, error);
    }
  }

  const screenshotState = mapLiveRingToScreenshotState(snapshot);
  renderCompetingMatrix(screenshotState);

  $("liveSkinsSection").hidden = viewMode === "competing";
  $("competingSection").hidden = viewMode === "skins";
  $("liveDot").classList.toggle("is-live", selectedState === "live" && liveConnected);
  $("liveModePill").textContent = selectedState === "live" ? (liveConnected ? "SSE 实时" : "等待连接") : `模拟 · ${STATE_LABELS[selectedState] || selectedState}`;
}

function syncToolbar() {
  document.querySelectorAll("#stateTabs .seg-btn").forEach((btn) => {
    const active = btn.dataset.state === selectedState;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("#densityGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.density === density);
  });
  document.querySelectorAll("#viewGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === viewMode);
  });
}

function bindToolbar() {
  document.querySelectorAll("#stateTabs .seg-btn").forEach((btn) => {
    btn.onclick = () => {
      selectedState = btn.dataset.state;
      syncToolbar();
      renderAll();
    };
  });
  document.querySelectorAll("#densityGroup .seg-btn").forEach((btn) => {
    btn.onclick = () => {
      density = btn.dataset.density;
      syncToolbar();
      renderAll();
    };
  });
  document.querySelectorAll("#viewGroup .seg-btn").forEach((btn) => {
    btn.onclick = () => {
      viewMode = btn.dataset.view;
      syncToolbar();
      renderAll();
    };
  });
  $("wallpaperToggle").onclick = () => {
    const dark = document.body.classList.toggle("dark-wallpaper");
    $("wallpaperLabel").textContent = dark ? "明亮壁纸" : "深色壁纸";
  };
}

async function connectLiveFeed() {
  try {
    const [stateRes, sysRes, cfgRes] = await Promise.all([
      fetch("/api/state").then((r) => r.json()),
      fetch("/api/system").then((r) => r.json()),
      fetch("/api/analyzer").then((r) => r.json())
    ]);
    liveState = stateRes;
    liveSystem = sysRes;
    liveConfig = cfgRes;
    liveConnected = true;
    if (selectedState === "live") renderAll();

    const source = new EventSource("/events");
    source.onmessage = (event) => {
      try {
        liveState = JSON.parse(event.data);
        liveConnected = true;
        if (selectedState === "live") renderAll();
      } catch {}
    };
    source.onerror = () => {
      liveConnected = false;
      if (selectedState === "live") renderAll();
    };
  } catch {
    liveConnected = false;
  }
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const queryState = params.get("state");
  if (queryState && STATE_LABELS[queryState]) selectedState = queryState;
  const queryDensity = params.get("density");
  if (queryDensity === "compact" || queryDensity === "expanded") density = queryDensity;
  const queryView = params.get("view");
  if (queryView === "all" || queryView === "skins" || queryView === "competing") viewMode = queryView;

  bindToolbar();
  syncToolbar();

  try {
    const discovered = await fetch("/api/skins").then((r) => r.json());
    if (Array.isArray(discovered) && discovered.length) skins = discovered;
  } catch {
    skins = [FALLBACK_SKIN];
  }

  await buildSkinsGrid();
  renderAll();
  void connectLiveFeed();
}

boot();
