import { companionStatus } from "./status.js";
import {
  SLASH_COMMANDS,
  buildDemoContext,
  completeSlashCommand,
  filterSlashCommands,
  isSlashQuery,
  moveSelection,
  parseUnifiedDiff
} from "./palette.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const isNative = params.has("native");
const forceDemo = params.get("demo") === "1";

const PREFS_KEY = "hoop.commandPalette.prefs.v1";
const defaultPrefs = { hotkey: "option+space", driftAlert: true };

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...defaultPrefs };
    return { ...defaultPrefs, ...JSON.parse(raw) };
  } catch {
    return { ...defaultPrefs };
  }
}

function savePrefs(next) {
  prefs = { ...prefs, ...next };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  window.webkit?.messageHandlers?.preferences?.postMessage(prefs);
  syncHotkeyLabels();
}

let prefs = loadPrefs();
let state = null;
let system = null;
let config = null;
let sessions = [];
let projects = [];
let diffData = null;
let connected = false;
let demoMode = forceDemo;
let busy = false;

// UI state
let visible = !params.has("hidden");
let mode = "triage"; // "triage" | "diff" | "project" | "session" | "settings"
let selectedIndex = 0;
let listItems = [];
let toastTimer = null;
let driftBannerDismissedId = "";
let lastAttentionId = "";
let lastNativeSize = "";

const hostName = (host) => ({ codex: "Codex", claude: "Claude Code" }[host] || "编程助手");

function hotkeyDisplay() {
  return prefs.hotkey === "cmd+shift+h" ? "⌘⇧H" : "⌥Space";
}

function syncHotkeyLabels() {
  const label = hotkeyDisplay();
  $("hotkeyHint").textContent = label;
  $("standbyKey").textContent = label;
}

function showToast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
}

async function api(url, body) {
  if (demoMode) throw new Error("演示模式下不调用后端接口。");
  const response = await fetch(url, body === undefined ? {} : {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(system?.project?.path ? { "x-hoop-project": encodeURIComponent(system.project.path) } : {})
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "操作未完成，请重试。");
  return payload;
}

function sizeNative() {
  if (!isNative) return;
  const width = 640;
  const height = 500;
  const sig = `${width}:${height}`;
  if (sig !== lastNativeSize) {
    lastNativeSize = sig;
    window.webkit?.messageHandlers?.resize?.postMessage({ width, height });
  }
}

function relativeTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function getSelectedSession() {
  const current = listItems[selectedIndex];
  if (current?.type === "session" && current.session) return current.session;
  const activeId = state?.session?.id;
  if (activeId) {
    const found = sessions.find((s) => s.id === activeId);
    if (found) return found;
  }
  return sessions.find((s) => s.pending) || sessions[0] || null;
}

function buildSidebarItems() {
  const query = $("commandInput").value;
  if (isSlashQuery(query)) {
    const matches = filterSlashCommands(query);
    return matches.map((cmd) => ({
      id: cmd.id,
      type: "command",
      group: "斜杠命令",
      command: cmd
    }));
  }

  const items = [];
  const drifted = sessions.filter((s) => s.pending && s.observing);
  const monitored = sessions.filter((s) => !(s.pending && s.observing));

  for (const s of drifted) {
    items.push({ id: `session:${s.id}`, type: "session", group: "偏航会话", session: s });
  }
  for (const s of monitored) {
    items.push({ id: `session:${s.id}`, type: "session", group: "监控中会话", session: s });
  }

  // Quick actions
  items.push(
    { id: "action:steer", type: "action", group: "快捷动作", title: "快捷纠偏 · 保持原方向", sub: "保存并复制纠偏指令", shortcut: "⌘1", action: "stay" },
    { id: "action:allow", type: "action", group: "快捷动作", title: "允许 / 放行当前偏航", sub: "忽略本次提醒并隐藏面板", shortcut: "⌘2", action: "ignore" },
    { id: "action:diff", type: "action", group: "快捷动作", title: "查看完整文件变更 Diff", sub: "语法着色与触发约束规则", shortcut: "⌘3", action: "diff" }
  );

  // Slash commands discovery
  for (const cmd of SLASH_COMMANDS) {
    items.push({ id: cmd.id, type: "command", group: "斜杠命令", command: cmd });
  }
  return items;
}

function setVisibility(nextVisible, options = {}) {
  visible = nextVisible;
  $("palette").hidden = !visible;
  $("zeroUiStandby").hidden = visible || isNative;
  updateDriftBanner();
  if (visible) {
    if (options.focus !== false) {
      requestAnimationFrame(() => {
        $("commandInput").focus();
        $("commandInput").select();
      });
    }
    sizeNative();
  } else if (isNative) {
    window.webkit?.messageHandlers?.hide?.postMessage({});
  }
}

function updateDriftBanner() {
  const pendingSession = sessions.find((s) => s.pending && s.observing);
  const pending = pendingSession?.pendingDecision || state?.pendingDecision;
  const shouldShow = !visible && !isNative && Boolean(pending) && prefs.driftAlert && driftBannerDismissedId !== pending.id;
  $("driftBanner").hidden = !shouldShow;
  if (shouldShow) {
    $("driftBannerTitle").textContent = pendingSession ? `检测到偏航 · ${pendingSession.title}` : "检测到方向偏航";
    $("driftBannerText").innerHTML = `按 <kbd class="kbd">${hotkeyDisplay()}</kbd> / <kbd class="kbd">⌘⇧H</kbd> 唤起 Hoop 命令面板`;
  }
}

function el(tag, className, textContent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent !== undefined && textContent !== null) node.textContent = textContent;
  return node;
}

function renderSidebar() {
  const prevId = listItems[selectedIndex]?.id;
  listItems = buildSidebarItems();
  if (listItems.length === 0) {
    selectedIndex = -1;
  } else {
    const keepIndex = prevId ? listItems.findIndex((i) => i.id === prevId) : -1;
    selectedIndex = keepIndex >= 0 ? keepIndex : Math.min(Math.max(selectedIndex, 0), listItems.length - 1);
  }

  const sidebar = $("sidebar");
  sidebar.replaceChildren();
  if (!listItems.length) {
    const empty = el("div", "sidebar-group", "未匹配到斜杠命令");
    sidebar.append(empty);
    return;
  }

  let currentGroup = "";
  listItems.forEach((item, index) => {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      sidebar.append(el("div", "sidebar-group", currentGroup));
    }

    const btn = el("button", "sidebar-item");
    btn.type = "button";
    btn.role = "option";
    btn.dataset.index = String(index);
    btn.setAttribute("aria-selected", String(index === selectedIndex));

    const main = el("div", "sidebar-item-main");
    if (item.type === "session") {
      const s = item.session;
      main.append(el("span", "sidebar-item-title", s.title || "未命名会话"));
      const subParts = [hostName(s.host), s.pending ? "方向偏航" : !s.observing ? "已暂停" : s.activity === "running" ? "监控中" : "待机", relativeTime(s.updatedAt)].filter(Boolean);
      main.append(el("span", "sidebar-item-sub", subParts.join(" · ")));
      btn.append(main);
      if (s.pending && s.observing) {
        btn.append(el("span", "sidebar-badge-drift", "偏航"));
      }
    } else if (item.type === "action") {
      main.append(el("span", "sidebar-item-title", item.title));
      main.append(el("span", "sidebar-item-sub", item.sub));
      btn.append(main, el("span", "sidebar-badge-muted", item.shortcut));
    } else if (item.type === "command") {
      main.append(el("span", "sidebar-item-cmd", item.command.command));
      main.append(el("span", "sidebar-item-sub", item.command.title));
      btn.append(main, el("span", "sidebar-badge-muted", item.command.shortcut));
    }

    btn.onclick = () => {
      selectedIndex = index;
      activateItem(item, { fromClick: true });
    };
    sidebar.append(btn);
  });

  const activeEl = sidebar.querySelector('[aria-selected="true"]');
  activeEl?.scrollIntoView({ block: "nearest" });
}

function renderSessionPreview(container, sessionObj) {
  const s = sessionObj;
  const activeState = state && (!s || state.session?.id === s.id) ? state : null;
  const pending = s?.pendingDecision || activeState?.pendingDecision || null;
  const missionRaw = s?.mission || activeState?.mission?.raw || "";
  const constraints = s?.constraints?.length ? s.constraints : (activeState?.mission?.constraints || []);
  const trajectory = s?.trajectory || activeState?.trajectory || null;
  const title = s?.title || activeState?.session?.title || activeState?.mission?.summary || (system?.project?.needsSelection ? "连接 Codex" : "等待 Codex 会话");
  const host = hostName(s?.host || activeState?.session?.host);

  const header = el("div", "preview-header");
  const titleGroup = el("div", "preview-title-group");
  const eyebrow = el("div", "preview-eyebrow");
  eyebrow.append(
    el("span", "", `${system?.project?.name || "Hoop"} · ${host}`),
    el("span", "", relativeTime(s?.updatedAt || activeState?.updatedAt))
  );
  titleGroup.append(eyebrow, el("h2", "preview-title", title));

  const chip = el("span", `status-chip ${pending ? "is-drift" : missionRaw ? "is-aligned" : "is-muted"}`,
    pending ? "检测到偏航" : !missionRaw ? "等待任务" : s && !s.observing ? "已暂停" : "方向一致");
  header.append(titleGroup, chip);
  container.append(header);

  if (!missionRaw && !pending) {
    const card = el("div", "context-card");
    card.append(
      el("div", "context-label", "连接 Codex"),
      el("p", "context-text", system?.project?.needsSelection
        ? "请先输入 /project 选择本地工作项目，再通过 /settings 连接检查模型。"
        : "在此项目中向 Codex 发送消息后，会话原话约束与变更上下文会自动同步至此面板。")
    );
    const actions = el("div", "action-row");
    const bProj = el("button", "btn btn-primary", "选择项目 (/project)");
    bProj.type = "button";
    bProj.onclick = () => switchMode("project");
    const bSet = el("button", "btn", "模型与偏好 (/settings)");
    bSet.type = "button";
    bSet.onclick = () => switchMode("settings");
    actions.append(bProj, bSet);
    card.append(actions);
    container.append(card);
    return;
  }

  // Original Constraint Card (NEVER truncated)
  const constraintCard = el("div", "context-card");
  const cLabel = el("div", "context-label");
  cLabel.append(el("span", "", "原话约束"), el("span", "context-label-en", "Original Constraint"));
  const quoteText = pending?.humanDirection || missionRaw;
  const quote = el("blockquote", "constraint-quote", quoteText);
  constraintCard.append(cLabel, quote);
  const extraConstraints = constraints.filter((c) => c && !quoteText.includes(c));
  if (extraConstraints.length) {
    constraintCard.append(el("p", "context-text", `补充约束：${extraConstraints.join("；")}`));
  }
  container.append(constraintCard);

  // Agent Change Context Card (NEVER truncated)
  const changeCard = el("div", `context-card ${pending ? "is-drift-card" : ""}`);
  const aLabel = el("div", "context-label");
  aLabel.append(
    el("span", "", "Agent 变更上下文"),
    el("span", "context-label-en", "Agent Change Context")
  );
  changeCard.append(aLabel);

  const reason = pending?.reasons?.[0] || pending?.why;
  if (reason) {
    const reasonEl = el("p", "context-text");
    reasonEl.append(el("strong", "", "偏航判定："), document.createTextNode(reason));
    changeCard.append(reasonEl);
  }

  const agentSummary = pending?.agentDirection || trajectory?.summary || "当前未检测到新的方向变更。";
  const agentEl = el("p", "context-text");
  agentEl.append(el("strong", "", pending ? "助手方案：" : "最新轨迹："), document.createTextNode(agentSummary));
  changeCard.append(agentEl);

  const files = pending?.files?.length
    ? pending.files
    : (diffData?.files?.map((f) => f.path) || []);
  if (files.length) {
    const fileList = el("div", "file-list");
    files.forEach((f) => fileList.append(el("span", "file-chip", f)));
    changeCard.append(fileList);
  }
  container.append(changeCard);

  // Quick action buttons when pending drift exists
  if (pending) {
    const actions = el("div", "action-row");
    const stayBtn = el("button", "btn btn-primary");
    stayBtn.type = "button";
    stayBtn.disabled = busy;
    stayBtn.innerHTML = '<span>保持原方向并复制纠偏</span><kbd class="kbd">⌘1</kbd>';
    stayBtn.onclick = () => void triggerDecision("stay");

    const allowBtn = el("button", "btn");
    allowBtn.type = "button";
    allowBtn.disabled = busy;
    allowBtn.innerHTML = '<span>放行 / 忽略</span><kbd class="kbd">⌘2</kbd>';
    allowBtn.onclick = () => void triggerDecision("ignore");

    const diffBtn = el("button", "btn btn-ghost");
    diffBtn.type = "button";
    diffBtn.innerHTML = '<span>完整 Diff</span><kbd class="kbd">⌘3</kbd>';
    diffBtn.onclick = () => switchMode("diff");

    actions.append(stayBtn, allowBtn, diffBtn);
    container.append(actions);
  }

  // Delivery receipt if present
  const status = state && system ? companionStatus(state, system, config, connected || demoMode) : null;
  if (status?.receipt && !pending) {
    const receiptCard = el("div", "context-card");
    receiptCard.append(
      el("div", "context-label", status.title),
      el("p", "context-text", status.detail)
    );
    if (status.receipt.guidance) {
      receiptCard.append(el("blockquote", "constraint-quote", status.receipt.guidance));
      const copyBtn = el("button", "btn", "再次复制纠偏文字");
      copyBtn.type = "button";
      copyBtn.onclick = () => void copyText(status.receipt.guidance);
      receiptCard.append(copyBtn);
    }
    container.append(receiptCard);
  }
}

function renderDiffPreview(container) {
  const header = el("div", "preview-header");
  const titleGroup = el("div", "preview-title-group");
  const branch = diffData?.branch || system?.project?.branch || "main";
  const fileCount = diffData?.files?.length || 0;
  titleGroup.append(
    el("div", "preview-eyebrow", `/diff · 分支 ${branch} · ${fileCount} 个变更文件`),
    el("h2", "preview-title", "完整文件变更 Diff 与触发约束")
  );
  const backBtn = el("button", "btn btn-ghost", "返回分诊");
  backBtn.type = "button";
  backBtn.onclick = () => switchMode("triage");
  header.append(titleGroup, backBtn);
  container.append(header);

  const constraint = diffData?.constraint || state?.pendingDecision?.humanDirection || state?.mission?.raw;
  if (constraint) {
    const card = el("div", "context-card is-drift-card");
    const label = el("div", "context-label");
    label.append(el("span", "", "触发的约束规则"), el("span", "context-label-en", "Triggered Constraint"));
    card.append(label, el("blockquote", "constraint-quote", constraint));
    if (diffData?.reason) {
      card.append(el("p", "context-text", diffData.reason));
    }
    container.append(card);
  }

  const parsedFiles = parseUnifiedDiff(diffData?.diff || "");
  if (!parsedFiles.length) {
    const empty = el("div", "context-card");
    empty.append(
      el("div", "context-label", "工作区暂无未提交 Diff"),
      el("p", "context-text", "当前项目目录下没有检测到未提交的 Git 文件变更。")
    );
    container.append(empty);
    return;
  }

  for (const file of parsedFiles) {
    const box = el("div", "diff-file");
    const fh = el("div", "diff-file-header");
    fh.append(el("span", "diff-file-path", file.path));
    const stats = el("span", "diff-stats");
    stats.append(
      el("span", "diff-stat-add", `+${file.additions}`),
      el("span", "diff-stat-del", `-${file.deletions}`)
    );
    fh.append(stats);
    box.append(fh);

    const code = el("div", "diff-code");
    for (const line of file.lines) {
      const row = el("div", `diff-line is-${line.type}`);
      row.append(
        el("span", "diff-num", line.oldNum),
        el("span", "diff-num", line.newNum),
        el("span", "diff-text", line.text)
      );
      code.append(row);
    }
    box.append(code);
    container.append(box);
  }
}

function renderProjectPreview(container) {
  const header = el("div", "preview-header");
  const titleGroup = el("div", "preview-title-group");
  titleGroup.append(
    el("div", "preview-eyebrow", `/project · 当前项目：${system?.project?.name || "未选择"}`),
    el("h2", "preview-title", "切换监听项目")
  );
  const backBtn = el("button", "btn btn-ghost", "返回");
  backBtn.type = "button";
  backBtn.onclick = () => switchMode("triage");
  header.append(titleGroup, backBtn);
  container.append(header);

  const list = el("div", "form-stack");
  if (projects.length) {
    for (const project of projects) {
      const isCurrent = project.path === system?.project?.path && !system?.project?.needsSelection;
      const item = el("button", `picker-item ${isCurrent ? "is-current" : ""}`);
      item.type = "button";
      const copy = el("div", "picker-item-copy");
      copy.append(el("strong", "", project.name), el("small", "", project.path));
      item.append(copy, el("span", "sidebar-badge-muted", isCurrent ? "当前" : "↵ 切换"));
      item.onclick = () => void selectProject(project.path);
      list.append(item);
    }
  } else {
    list.append(el("p", "form-note", "未发现最近的 Codex 项目，可直接在下方填写本地项目绝对路径。"));
  }
  container.append(list);

  if (window.webkit?.messageHandlers?.projectPicker) {
    const pickerBtn = el("button", "btn", "在访达中选择其他文件夹…");
    pickerBtn.type = "button";
    pickerBtn.onclick = () => window.webkit.messageHandlers.projectPicker.postMessage({});
    container.append(pickerBtn);
  }

  const form = el("form", "form-stack");
  const field = el("label", "field");
  field.append(el("span", "field-label", "项目绝对路径"));
  const input = el("input", "field-input is-mono");
  input.id = "projectPathInput";
  input.required = true;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = system?.project?.path || "";
  input.placeholder = "/Users/you/workspace/project";
  field.append(input);
  const submit = el("button", "btn btn-primary", "切换至该项目");
  submit.type = "submit";
  form.append(field, submit);
  form.onsubmit = (e) => {
    e.preventDefault();
    void selectProject(input.value.trim());
  };
  container.append(form);
}

function renderSessionListPreview(container) {
  const header = el("div", "preview-header");
  const titleGroup = el("div", "preview-title-group");
  titleGroup.append(
    el("div", "preview-eyebrow", `/session · ${system?.project?.name || ""} · 共 ${sessions.length} 个会话`),
    el("h2", "preview-title", "切换活跃会话")
  );
  const backBtn = el("button", "btn btn-ghost", "返回");
  backBtn.type = "button";
  backBtn.onclick = () => switchMode("triage");
  header.append(titleGroup, backBtn);
  container.append(header);

  const followRow = el("button", `picker-item ${system?.selection?.automatic ? "is-current" : ""}`);
  followRow.type = "button";
  const fCopy = el("div", "picker-item-copy");
  fCopy.append(el("strong", "", "自动跟随偏航与活跃会话"), el("small", "", "优先展示有偏航提醒的会话，其次展示正在工作的会话"));
  followRow.append(fCopy, el("span", "sidebar-badge-muted", system?.selection?.automatic ? "已开启" : "开启"));
  followRow.onclick = () => void selectSession("");
  container.append(followRow);

  const list = el("div", "form-stack");
  for (const s of sessions) {
    const row = el("div", `picker-item ${s.selected ? "is-current" : ""}`);
    const copy = el("div", "picker-item-copy");
    copy.style.flex = "1";
    copy.style.cursor = "pointer";
    copy.append(
      el("strong", "", s.title || "未命名会话"),
      el("small", "", [hostName(s.host), s.pending ? "方向偏航" : s.observing ? "监控中" : "已暂停", relativeTime(s.updatedAt)].filter(Boolean).join(" · "))
    );
    copy.onclick = () => void selectSession(s.id);

    const sw = el("input", "switch");
    sw.type = "checkbox";
    sw.checked = s.observing;
    sw.title = "开关此会话观察";
    sw.onchange = () => void toggleSessionMute(s.id, !sw.checked);

    row.append(copy, sw);
    list.append(row);
  }
  if (!sessions.length) {
    list.append(el("p", "form-note", "当前项目尚未发现 Codex 会话。"));
  }
  container.append(list);
}

function renderSettingsPreview(container) {
  const header = el("div", "preview-header");
  const titleGroup = el("div", "preview-title-group");
  titleGroup.append(
    el("div", "preview-eyebrow", `/settings · ${system?.project?.name || "Hoop"}`),
    el("h2", "preview-title", "模型、快捷键与偏航提醒设置")
  );
  const backBtn = el("button", "btn btn-ghost", "完成");
  backBtn.type = "button";
  backBtn.onclick = () => switchMode("triage");
  header.append(titleGroup, backBtn);
  container.append(header);

  // Observer switch
  const obsRow = el("label", "setting-row");
  const obsCopy = el("div", "setting-row-copy");
  obsCopy.append(
    el("strong", "", "自动观察当前项目"),
    el("small", "", system?.observer?.enabled ? `正在监听 · 已发现 ${system?.observer?.sessions || 0} 个会话` : "已暂停监听")
  );
  const obsSwitch = el("input", "switch");
  obsSwitch.type = "checkbox";
  obsSwitch.checked = Boolean(system?.observer?.enabled);
  obsSwitch.onchange = () => void toggleObserver(obsSwitch.checked);
  obsRow.append(obsCopy, obsSwitch);
  container.append(obsRow);

  // Hotkey preference
  const hkRow = el("div", "setting-row");
  const hkCopy = el("div", "setting-row-copy");
  hkCopy.append(
    el("strong", "", "全局唤起快捷键"),
    el("small", "", "macOS 与浏览器均支持 ⌥Space 主热键与 ⌘⇧H 备选热键")
  );
  const hkSelect = el("select", "field-select");
  hkSelect.style.width = "148px";
  hkSelect.innerHTML = '<option value="option+space">⌥Space（默认）</option><option value="cmd+shift+h">⌘⇧H（备选）</option>';
  hkSelect.value = prefs.hotkey;
  hkSelect.onchange = () => {
    savePrefs({ hotkey: hkSelect.value });
    showToast(`已切换主快捷键显示为 ${hotkeyDisplay()}`);
  };
  hkRow.append(hkCopy, hkSelect);
  container.append(hkRow);

  // Lightweight drift alert toggle
  const alertRow = el("label", "setting-row");
  const alertCopy = el("div", "setting-row-copy");
  alertCopy.append(
    el("strong", "", "偏航轻量顶部提醒"),
    el("small", "", "Zero-UI 隐身态检测到新偏航时，仅显示可消失的按键唤起提示")
  );
  const alertSwitch = el("input", "switch");
  alertSwitch.type = "checkbox";
  alertSwitch.checked = Boolean(prefs.driftAlert);
  alertSwitch.onchange = () => {
    savePrefs({ driftAlert: alertSwitch.checked });
    showToast(alertSwitch.checked ? "已开启偏航轻量提醒" : "已关闭偏航轻量提醒");
  };
  alertRow.append(alertCopy, alertSwitch);
  container.append(alertRow);

  // Analyzer model configuration form
  const form = el("form", "context-card");
  form.append(el("div", "context-label", "检查模型配置（连接 Codex 观察分析）"));
  const preset = !config?.model || (config.endpoint === "https://api.deepseek.com" && config.model === "deepseek-v4-flash");

  const provField = el("label", "field");
  provField.append(el("span", "field-label", "模型服务"));
  const provSelect = el("select", "field-select");
  provSelect.innerHTML = '<option value="deepseek">DeepSeek Flash（推荐）</option><option value="custom">其他 OpenAI 兼容接口</option>';
  provSelect.value = preset ? "deepseek" : "custom";
  provField.append(provSelect);

  const customWrap = el("div", "form-stack");
  customWrap.hidden = preset;
  const epField = el("label", "field");
  epField.append(el("span", "field-label", "接口地址"));
  const epInput = el("input", "field-input is-mono");
  epInput.type = "url";
  epInput.value = preset ? "https://api.deepseek.com" : (config?.endpoint || "");
  epField.append(epInput);

  const modelField = el("label", "field");
  modelField.append(el("span", "field-label", "模型名称"));
  const modelInput = el("input", "field-input is-mono");
  modelInput.value = preset ? "deepseek-v4-flash" : (config?.model || "");
  modelField.append(modelInput);
  customWrap.append(epField, modelField);

  provSelect.onchange = () => {
    const isPreset = provSelect.value === "deepseek";
    customWrap.hidden = isPreset;
    if (isPreset) {
      epInput.value = "https://api.deepseek.com";
      modelInput.value = "deepseek-v4-flash";
    }
  };

  const keyField = el("label", "field");
  keyField.append(el("span", "field-label", "API 密钥"));
  const keyInput = el("input", "field-input is-mono");
  keyInput.type = "password";
  keyInput.autocomplete = "off";
  keyInput.placeholder = config?.hasApiKey ? "已保存密钥（留空保持不变）" : "填写服务商 API 密钥";
  keyField.append(keyInput);

  const statusOut = el("output", "form-status");
  const actionRow = el("div", "action-row");
  const saveBtn = el("button", "btn btn-primary", "测试连接并保存");
  saveBtn.type = "submit";
  actionRow.append(saveBtn);

  if (window.webkit?.messageHandlers?.quit) {
    const quitBtn = el("button", "btn btn-ghost", "退出 Hoop");
    quitBtn.type = "button";
    quitBtn.onclick = () => window.webkit.messageHandlers.quit.postMessage({});
    actionRow.append(quitBtn);
  }

  const usage = system?.usage;
  const usageText = usage?.available === false
    ? "用量统计暂不可用"
    : `今日检查 ${usage?.requests || 0} 次 · 输入 ${(usage?.inputTokens || 0).toLocaleString()} / 输出 ${(usage?.outputTokens || 0).toLocaleString()} 词元`;

  form.append(provField, customWrap, keyField, statusOut, actionRow, el("p", "form-note", `${usageText} · 仅发送有限公开摘录，不上传源码。`));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (demoMode) {
      statusOut.textContent = "演示模式：模型配置已模拟保存。";
      showToast("演示模式：已保存偏好设置");
      return;
    }
    if (busy) return;
    busy = true;
    saveBtn.disabled = true;
    statusOut.textContent = "正在验证模型连接…";
    try {
      const payload = {
        mode: "model",
        endpoint: epInput.value.trim(),
        model: modelInput.value.trim(),
        apiKey: keyInput.value.trim()
      };
      await api("/api/analyzer/test", payload);
      config = await api("/api/analyzer", payload);
      keyInput.value = "";
      statusOut.textContent = "模型连接成功并已保存。";
      showToast("模型配置已保存");
      await refreshAll();
    } catch (err) {
      statusOut.textContent = err.message;
    } finally {
      busy = false;
      saveBtn.disabled = false;
    }
  };
  container.append(form);
}

function renderPreview() {
  const container = $("preview");
  container.replaceChildren();

  const currentItem = listItems[selectedIndex];
  let effectiveMode = mode;
  if (isSlashQuery($("commandInput").value) && currentItem?.type === "command") {
    const cmdMode = currentItem.command.mode;
    if (["diff", "project", "session", "settings"].includes(cmdMode)) {
      effectiveMode = cmdMode;
    }
  }

  if (effectiveMode === "diff") {
    renderDiffPreview(container);
  } else if (effectiveMode === "project") {
    renderProjectPreview(container);
  } else if (effectiveMode === "session") {
    renderSessionListPreview(container);
  } else if (effectiveMode === "settings") {
    renderSettingsPreview(container);
  } else {
    renderSessionPreview(container, getSelectedSession());
  }
}

function renderChrome() {
  const status = state && system ? companionStatus(state, system, config, connected || demoMode) : { ring: "dormant", compact: "连接中" };
  const hasDrift = sessions.some((s) => s.pending && s.observing) || Boolean(state?.pendingDecision);
  $("brandMark").dataset.state = hasDrift ? "drift" : status.ring;

  const modeLabels = {
    triage: "",
    diff: "/diff",
    project: "/project",
    session: "/session",
    settings: "/settings"
  };
  const tagText = isSlashQuery($("commandInput").value) ? "斜杠命令" : modeLabels[mode];
  $("modeTag").textContent = tagText;
  $("modeTag").hidden = !tagText;

  const projectName = system?.project?.needsSelection ? "连接 Codex" : (system?.project?.name || "Hoop");
  const branch = diffData?.branch || system?.project?.branch || "";
  $("footerProject").textContent = projectName;
  $("footerSep").hidden = !branch;
  $("footerBranch").textContent = branch;

  // Notify macOS companion of attention state
  const pendingDecision = sessions.find((s) => s.pending && s.observing)?.pendingDecision || state?.pendingDecision;
  const attentionId = pendingDecision?.id || "";
  window.webkit?.messageHandlers?.status?.postMessage({
    title: hasDrift ? "检测到方向偏航" : status.compact,
    attention: hasDrift,
    attentionId,
    observing: Boolean(system?.observer?.enabled),
    driftAlert: Boolean(prefs.driftAlert)
  });

  if (attentionId && attentionId !== lastAttentionId) {
    lastAttentionId = attentionId;
    driftBannerDismissedId = "";
  }
  updateDriftBanner();
}

function render() {
  renderChrome();
  renderSidebar();
  renderPreview();
  sizeNative();
}

function switchMode(nextMode) {
  mode = nextMode;
  if (nextMode === "diff" && !demoMode) {
    void api("/api/diff").then((d) => { diffData = d; render(); }).catch(() => {});
  }
  if (nextMode === "project" && !demoMode) {
    void api("/api/projects").then((p) => { projects = p; render(); }).catch(() => {});
  }
  if (nextMode === "session" && !demoMode) {
    void api("/api/sessions").then((s) => { sessions = s; render(); }).catch(() => {});
  }
  render();
}

async function copyText(value) {
  if (!value) return;
  try {
    if (window.webkit?.messageHandlers?.clipboard) {
      await window.webkit.messageHandlers.clipboard.postMessage(value);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    }
  } catch {}
}

async function triggerDecision(action, customNote = "") {
  const sessionObj = getSelectedSession();
  const pending = sessionObj?.pendingDecision || state?.pendingDecision;
  const sessionId = sessionObj?.id || state?.session?.id;

  if (!pending) {
    if (customNote && sessionId) {
      await sendSteeringText(customNote, sessionId);
      return;
    }
    showToast("当前会话暂无待处理的偏航提醒。");
    return;
  }

  if (demoMode) {
    const guidance = customNote || `请遵循原话约束：${pending.humanDirection}`;
    if (action !== "ignore") await copyText(guidance);
    sessionObj.pending = false;
    sessionObj.pendingDecision = null;
    if (state?.session?.id === sessionObj.id) {
      state.pendingDecision = null;
      state.status = "resolved";
      state.lastDecision = { id: pending.id, action, guidance, delivery: action === "ignore" ? "not-required" : "manual", at: new Date().toISOString() };
    }
    $("commandInput").value = "";
    showToast(action === "ignore" ? "已放行并收起当前偏航" : "纠偏指令已保存并复制到剪贴板");
    render();
    setVisibility(false);
    return;
  }

  if (busy) return;
  busy = true;
  render();
  try {
    const payload = await api("/api/decision", {
      action,
      session_id: sessionId,
      decision_id: pending.id,
      ...(customNote ? { note: customNote } : {})
    });
    state = payload.state;
    if (action !== "ignore" && payload.result?.guidance) {
      await copyText(payload.result.guidance);
    }
    $("commandInput").value = "";
    showToast(action === "ignore" ? "已放行并收起当前偏航" : "纠偏指令已保存并复制，粘贴回原会话生效");
    await refreshAll();
    setVisibility(false);
  } catch (err) {
    showToast(err.message);
  } finally {
    busy = false;
    render();
  }
}

async function sendSteeringText(text, sessionId) {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (demoMode) {
    await copyText(trimmed);
    $("commandInput").value = "";
    showToast("纠偏指令已复制到剪贴板，面板已隐身");
    setVisibility(false);
    return;
  }
  if (busy) return;
  busy = true;
  try {
    state = await api("/api/intent", { prompt: trimmed, newTask: false, session_id: sessionId });
    await copyText(trimmed);
    $("commandInput").value = "";
    showToast("已更新方向约束并复制到剪贴板");
    await refreshAll();
    setVisibility(false);
  } catch (err) {
    showToast(err.message);
  } finally {
    busy = false;
    render();
  }
}

async function selectProject(projectPath) {
  if (!projectPath) return;
  if (demoMode) {
    const found = projects.find((p) => p.path === projectPath) || { name: projectPath.split("/").pop() || projectPath, path: projectPath };
    system.project.name = found.name;
    system.project.path = found.path;
    system.project.needsSelection = false;
    mode = "triage";
    $("commandInput").value = "";
    showToast(`已切换项目至 ${found.name}`);
    render();
    return;
  }
  try {
    await api("/api/project", { path: projectPath });
    window.webkit?.messageHandlers?.projectSelected?.postMessage(projectPath);
    mode = "triage";
    $("commandInput").value = "";
    await refreshAll();
    showToast(`已切换监听项目：${system.project.name}`);
  } catch (err) {
    showToast(err.message);
  }
}

async function selectSession(sessionId) {
  if (demoMode) {
    system.selection.automatic = !sessionId;
    sessions.forEach((s) => { s.selected = Boolean(sessionId && s.id === sessionId); });
    const target = sessions.find((s) => s.id === sessionId) || sessions[0];
    if (target) {
      state.session.id = target.id;
      state.session.title = target.title;
      state.mission.raw = target.mission;
      state.pendingDecision = target.pendingDecision;
    }
    mode = "triage";
    $("commandInput").value = "";
    showToast(sessionId ? `已切换会话：${target?.title || sessionId}` : "已开启自动跟随");
    render();
    return;
  }
  try {
    state = await api("/api/session", { session_id: sessionId });
    system = await api("/api/system");
    mode = "triage";
    $("commandInput").value = "";
    await refreshAll();
    showToast(sessionId ? "已切换活跃会话" : "已开启自动跟随");
  } catch (err) {
    showToast(err.message);
  }
}

async function toggleSessionMute(sessionId, muted) {
  if (demoMode) {
    const target = sessions.find((s) => s.id === sessionId);
    if (target) target.observing = !muted;
    render();
    return;
  }
  try {
    await api("/api/mute", { session_id: sessionId, muted });
    await refreshAll();
  } catch (err) {
    showToast(err.message);
  }
}

async function toggleObserver(enabled) {
  if (demoMode) {
    system.observer.enabled = enabled;
    showToast(enabled ? "已开启项目观察" : "已暂停项目观察");
    render();
    return;
  }
  try {
    system.observer = await api("/api/observer", { enabled });
    showToast(enabled ? "已开启项目观察" : "已暂停项目观察");
    render();
  } catch (err) {
    showToast(err.message);
  }
}

function activateItem(item, options = {}) {
  if (!item) return;
  if (item.type === "session") {
    mode = "triage";
    render();
    if (!options.fromClick && item.session?.id && state?.session?.id !== item.session.id) {
      void selectSession(item.session.id);
    }
    return;
  }
  if (item.type === "action") {
    if (item.action === "diff") {
      switchMode("diff");
    } else {
      void triggerDecision(item.action);
    }
    return;
  }
  if (item.type === "command") {
    const cmd = item.command;
    $("commandInput").value = "";
    if (cmd.mode === "clear") {
      void triggerDecision("ignore");
    } else {
      switchMode(cmd.mode);
    }
  }
}

function handleCommandEnter() {
  const raw = $("commandInput").value.trim();
  if (isSlashQuery(raw)) {
    const current = listItems[selectedIndex];
    if (current?.type === "command") {
      activateItem(current);
      return;
    }
    const matches = filterSlashCommands(raw);
    if (matches.length) {
      activateItem({ type: "command", command: matches[0] });
    }
    return;
  }

  if (raw) {
    const sessionObj = getSelectedSession();
    const pending = sessionObj?.pendingDecision || state?.pendingDecision;
    if (pending) {
      void triggerDecision("stay", raw);
    } else {
      void sendSteeringText(raw, sessionObj?.id || state?.session?.id || "preview");
    }
    return;
  }

  const current = listItems[selectedIndex];
  if (current) activateItem(current);
}

// Global keyboard controller
document.addEventListener("keydown", (event) => {
  const isMeta = event.metaKey || event.ctrlKey;
  const keyLower = event.key.toLowerCase();

  // Summon / toggle global hotkeys: Option+Space, Cmd+Shift+H, Cmd+K
  if ((event.altKey && event.code === "Space") || (isMeta && event.shiftKey && keyLower === "h") || (isMeta && !event.shiftKey && keyLower === "k")) {
    event.preventDefault();
    if (!visible) {
      setVisibility(true);
    } else {
      $("commandInput").focus();
      $("commandInput").select();
    }
    return;
  }

  if (!visible) return;

  // Esc: return from submode or hide completely to Zero-UI
  if (event.key === "Escape") {
    event.preventDefault();
    if ($("commandInput").value) {
      $("commandInput").value = "";
      render();
      return;
    }
    if (mode !== "triage") {
      switchMode("triage");
      return;
    }
    setVisibility(false);
    return;
  }

  // Quick action shortcuts: ⌘1 Steer, ⌘2 Allow, ⌘3 Diff
  if (isMeta && !event.shiftKey && !event.altKey) {
    if (event.key === "1") {
      event.preventDefault();
      void triggerDecision("stay", $("commandInput").value.trim());
      return;
    }
    if (event.key === "2") {
      event.preventDefault();
      void triggerDecision("ignore");
      return;
    }
    if (event.key === "3") {
      event.preventDefault();
      switchMode(mode === "diff" ? "triage" : "diff");
      return;
    }
  }

  const inFormControl = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName) && document.activeElement !== $("commandInput");
  if (inFormControl) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    selectedIndex = moveSelection(selectedIndex, 1, listItems.length);
    if (listItems[selectedIndex]?.type === "session" && mode !== "triage") mode = "triage";
    render();
    return;
  }

  if (event.key === "ArrowUp") {
    event.preventDefault();
    selectedIndex = moveSelection(selectedIndex, -1, listItems.length);
    if (listItems[selectedIndex]?.type === "session" && mode !== "triage") mode = "triage";
    render();
    return;
  }

  if (event.key === "Tab") {
    const completed = completeSlashCommand($("commandInput").value);
    if (completed) {
      event.preventDefault();
      $("commandInput").value = completed;
      selectedIndex = 0;
      render();
    }
    return;
  }

  if (event.key === "Enter" && document.activeElement === $("commandInput")) {
    event.preventDefault();
    handleCommandEnter();
  }
});

$("commandInput").addEventListener("input", () => {
  selectedIndex = 0;
  render();
});

$("desktopBackdrop").addEventListener("mousedown", (event) => {
  if (!isNative && visible && event.target === $("desktopBackdrop")) {
    setVisibility(false);
  }
});

$("standbyTrigger").onclick = () => setVisibility(true);
$("driftBannerOpen").onclick = () => setVisibility(true);
$("driftBannerClose").onclick = () => {
  const pending = sessions.find((s) => s.pending && s.observing)?.pendingDecision || state?.pendingDecision;
  driftBannerDismissedId = pending?.id || "dismissed";
  updateDriftBanner();
};

async function refreshAll() {
  if (demoMode) return;
  const [nextState, nextSystem, nextConfig, nextSessions, nextDiff] = await Promise.all([
    api("/api/state"),
    api("/api/system"),
    api("/api/analyzer"),
    api("/api/sessions"),
    api("/api/diff").catch(() => null)
  ]);
  state = nextState;
  system = nextSystem;
  config = nextConfig;
  sessions = nextSessions;
  if (nextDiff) diffData = nextDiff;
  connected = true;
  render();
}

function applyDemoMode() {
  demoMode = true;
  connected = true;
  const demo = buildDemoContext();
  state = demo.state;
  system = demo.system;
  config = demo.config;
  sessions = demo.sessions;
  projects = demo.projects;
  diffData = demo.diff;
  render();
}

async function boot() {
  syncHotkeyLabels();
  const initialView = params.get("view");
  if (["diff", "project", "session", "settings"].includes(initialView)) {
    mode = initialView;
  }
  if (forceDemo || location.protocol === "file:") {
    applyDemoMode();
    const initialSlash = params.get("slash");
    if (initialSlash) {
      $("commandInput").value = initialSlash;
      render();
    }
    setVisibility(visible, { focus: visible });
    return;
  }

  try {
    await refreshAll();
    const initialSlash = params.get("slash");
    if (initialSlash) {
      $("commandInput").value = initialSlash;
      render();
    }
    setVisibility(visible, { focus: visible });

    const source = new EventSource("/events");
    source.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data);
        if (system && next.project.root !== system.project.path) return;
        state = next;
        connected = true;
        void api("/api/sessions").then((s) => { sessions = s; render(); }).catch(() => render());
      } catch {}
    };
    source.onerror = () => {
      connected = false;
      renderChrome();
    };
    setInterval(() => {
      if (!demoMode) void refreshAll().catch(() => { connected = false; renderChrome(); });
    }, 4000);
  } catch {
    applyDemoMode();
    setVisibility(visible, { focus: visible });
  }
}

window.hoopChooseProject = (projectPath) => void selectProject(projectPath);
window.hoopNativeAction = (action) => {
  if (action === "summon" || action === "show") {
    mode = "triage";
    $("commandInput").value = "";
    setVisibility(true);
    render();
    return;
  }
  if (action === "settings") {
    setVisibility(true);
    switchMode("settings");
    return;
  }
  if (action === "diff") {
    setVisibility(true);
    switchMode("diff");
    return;
  }
  if (action === "pause" && system) {
    void toggleObserver(!system.observer.enabled);
  }
};

boot();
