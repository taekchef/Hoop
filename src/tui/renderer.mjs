import { STYLE, paint } from "./ansi.mjs";
import { displayWidth, fitLine, truncateToWidth, wrapText } from "./width.mjs";
import { getSelectedSession } from "./state-machine.mjs";

function formatClock(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function statusMeta(status) {
  switch (status) {
    case "drift":
      return { badge: "! 偏航", short: "偏航", color: STYLE.drift, bg: STYLE.driftBg };
    case "fork":
      return { badge: "? 分叉", short: "分叉", color: STYLE.fork, bg: STYLE.forkBg };
    case "aligned":
    case "listening":
      return { badge: "* 推进", short: "推进中", color: STYLE.aligned, bg: STYLE.alignedBg };
    case "resolved":
      return { badge: "+ 已拉回", short: "已拉回", color: STYLE.resolved, bg: STYLE.barBg };
    default:
      return { badge: "- 待命", short: "待命", color: STYLE.muted, bg: STYLE.barBg };
  }
}

function connectionBadge(uiState) {
  if (uiState.mode === "demo") {
    return paint(" DEMO 演示 ", STYLE.bold, STYLE.info, STYLE.selectedBg);
  }
  if (uiState.connection === "connected") {
    return paint(" LIVE SSE 已连接 ", STYLE.bold, STYLE.aligned, STYLE.alignedBg);
  }
  if (uiState.connection === "reconnecting") {
    return paint(" LIVE 重连中... ", STYLE.bold, STYLE.fork, STYLE.forkBg);
  }
  if (uiState.connection === "connecting") {
    return paint(" LIVE 连接中... ", STYLE.bold, STYLE.info, STYLE.selectedBg);
  }
  return paint(" LIVE 未连接 ", STYLE.bold, STYLE.drift, STYLE.driftBg);
}

function drawBox(title, bodyLines, width, height, options = {}) {
  const w = Math.max(10, width);
  const h = Math.max(3, height);
  const innerW = w - 2;
  const innerH = h - 2;
  const borderStyle = options.borderStyle || STYLE.border;
  const titleStyle = options.titleStyle || `${STYLE.bold}${STYLE.textStrong}`;
  const rightMeta = options.rightMeta || "";

  const leftTitle = title ? ` ${title} ` : "";
  const rightPart = rightMeta ? ` ${rightMeta} ` : "";
  const leftW = displayWidth(leftTitle);
  const rightW = displayWidth(rightPart);
  const availForTitle = Math.max(0, innerW - 2 - (rightW > 0 ? rightW + 1 : 0));
  const clippedTitle = leftW > availForTitle ? truncateToWidth(leftTitle, availForTitle, "...") : leftTitle;
  const usedW = displayWidth(clippedTitle) + rightW;
  const fillDash = Math.max(0, innerW - 1 - usedW);

  const topLine =
    paint("┌─", borderStyle) +
    paint(clippedTitle, titleStyle) +
    paint("─".repeat(fillDash), borderStyle) +
    (rightPart ? paint(rightPart, STYLE.muted) : "") +
    paint("┐", borderStyle);

  const rows = [fitLine(topLine, w, "")];

  for (let i = 0; i < innerH; i += 1) {
    const content = i < bodyLines.length ? bodyLines[i] : "";
    const fitted = fitLine(content, innerW, "...");
    rows.push(
      paint("│", borderStyle) +
      fitted +
      STYLE.reset +
      paint("│", borderStyle)
    );
  }

  const bottomLine = paint(`└${"─".repeat(innerW)}┘`, borderStyle);
  rows.push(fitLine(bottomLine, w, ""));
  return rows;
}

function colorizeDiffLine(line) {
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")) {
    return paint(line, STYLE.bold, STYLE.diffMeta);
  }
  if (line.startsWith("@@")) {
    return paint(line, STYLE.diffHunk);
  }
  if (line.startsWith("+")) {
    return paint(line, STYLE.diffAdd);
  }
  if (line.startsWith("-")) {
    return paint(line, STYLE.diffDel);
  }
  return paint(line, STYLE.muted);
}

function renderTopBar(uiState, cols, now) {
  const driftCount = uiState.sessions.filter((s) => s.status === "drift").length;
  const forkCount = uiState.sessions.filter((s) => s.status === "fork").length;
  const activeCount = uiState.sessions.length;

  const brand = paint(" HOOP TUI ", STYLE.bold, STYLE.textStrong, STYLE.barBg);
  const conn = connectionBadge(uiState);
  const stats = [
    paint(`会话:${activeCount}`, STYLE.text, STYLE.barBg),
    driftCount > 0
      ? paint(`偏航:${driftCount}`, STYLE.bold, STYLE.drift, STYLE.barBg)
      : paint("偏航:0", STYLE.muted, STYLE.barBg),
    forkCount > 0
      ? paint(`分叉:${forkCount}`, STYLE.fork, STYLE.barBg)
      : paint("分叉:0", STYLE.muted, STYLE.barBg)
  ].join(paint(" | ", STYLE.subtle, STYLE.barBg));

  const notifyLabel = uiState.notifyEnabled
    ? paint("通知:开", STYLE.aligned, STYLE.barBg)
    : paint("通知:关", STYLE.muted, STYLE.barBg);
  const clock = paint(formatClock(now), STYLE.muted, STYLE.barBg);

  const left = `${brand}${paint(" ", STYLE.barBg)}${conn}${paint("  ", STYLE.barBg)}${stats}`;
  const right = `${notifyLabel}${paint(" | ", STYLE.subtle, STYLE.barBg)}${clock}${paint(" ", STYLE.barBg)}`;

  const leftW = displayWidth(left);
  const rightW = displayWidth(right);

  if (leftW + rightW + 1 <= cols) {
    const gap = paint(" ".repeat(cols - leftW - rightW), STYLE.barBg);
    return fitLine(left + gap + right, cols, "");
  }
  return paint(fitLine(left, cols, "..."), STYLE.barBg);
}

function renderSidebar(uiState, width, height) {
  const innerW = Math.max(8, width - 2);
  const lines = [];
  const driftCount = uiState.sessions.filter((s) => s.status === "drift").length;

  if (!uiState.sessions.length) {
    lines.push("");
    lines.push(paint(" 暂无活跃会话", STYLE.muted));
    lines.push(paint(" 启动代理或使用", STYLE.subtle));
    lines.push(paint(" hoop tui --demo", STYLE.info));
  } else {
    uiState.sessions.forEach((session, idx) => {
      const selected = idx === uiState.selectedIndex;
      const meta = statusMeta(session.status);
      const pointer = selected ? ">" : " ";
      const rowBg = selected ? STYLE.selectedBg : "";

      const headerLeft = `${pointer} ${meta.badge}`;
      const hostTag = session.host || "agent";
      const headerGap = Math.max(1, innerW - displayWidth(headerLeft) - displayWidth(hostTag) - 1);
      const line1 =
        paint(headerLeft, STYLE.bold, meta.color, rowBg) +
        paint(" ".repeat(headerGap), rowBg) +
        paint(`${hostTag} `, STYLE.muted, rowBg);

      const titleText = `  ${session.project} / ${session.title}`;
      const line2 = paint(
        fitLine(titleText, innerW, "..."),
        selected ? STYLE.bold : "",
        selected ? STYLE.textStrong : STYLE.text,
        rowBg
      );

      lines.push(fitLine(line1, innerW, ""));
      lines.push(line2);

      if (idx < uiState.sessions.length - 1) {
        lines.push(paint(" " + "─".repeat(Math.max(1, innerW - 2)), STYLE.border));
      }
    });
  }

  return drawBox("会话列表", lines, width, height, {
    rightMeta: driftCount > 0 ? `!${driftCount}` : `${uiState.sessions.length}`,
    borderStyle: STYLE.border
  });
}

function buildMissionLines(session, innerW) {
  const lines = [];
  const raw = session.mission?.raw || session.mission?.summary || "（暂无原话记录）";

  lines.push(paint(" 用户原话", STYLE.bold, STYLE.info));
  for (const l of wrapText(`「${raw}」`, Math.max(8, innerW - 2))) {
    lines.push(` ${paint(l, STYLE.textStrong)}`);
  }

  const constraints = session.mission?.constraints || [];
  if (constraints.length > 0) {
    lines.push("");
    lines.push(paint(" 硬性约束边界", STYLE.bold, STYLE.textStrong));
    for (const item of constraints) {
      const wrapped = wrapText(item, Math.max(8, innerW - 4));
      wrapped.forEach((wLine, i) => {
        const prefix = i === 0 ? paint(" - ", STYLE.info) : "   ";
        lines.push(`${prefix}${paint(wLine, STYLE.text)}`);
      });
    }
  }

  const rules = session.mission?.rules || [];
  if (rules.length > 0) {
    lines.push("");
    lines.push(paint(" 已保留规则", STYLE.bold, STYLE.muted));
    for (const rule of rules) {
      for (const l of wrapText(rule, Math.max(8, innerW - 4))) {
        lines.push(` ${paint("* " + l, STYLE.muted)}`);
      }
    }
  }

  if (session.lastDecision) {
    lines.push("");
    lines.push(paint(" 最近纠偏记录", STYLE.bold, STYLE.resolved));
    for (const l of wrapText(session.lastDecision.guidance || "已处理", Math.max(8, innerW - 3))) {
      lines.push(` ${paint(l, STYLE.resolved)}`);
    }
  }

  return lines;
}

function buildAgentLines(session, innerW, maxDiffLines = 10) {
  const lines = [];
  const meta = statusMeta(session.status);

  lines.push(paint(" 当前行动", STYLE.bold, meta.color));
  const traj = session.trajectory?.summary || "等待 Agent 报告下一步行动...";
  for (const l of wrapText(traj, Math.max(8, innerW - 2))) {
    lines.push(` ${paint(l, STYLE.textStrong)}`);
  }

  if (session.pendingDecision) {
    lines.push("");
    const alertLabel = session.pendingDecision.kind === "drift" ? " ! 偏航依据" : " ? 分叉依据";
    lines.push(paint(alertLabel, STYLE.bold, meta.color));
    const why = session.pendingDecision.why || session.pendingDecision.agentDirection || "";
    for (const l of wrapText(why, Math.max(8, innerW - 2))) {
      lines.push(` ${paint(l, meta.color)}`);
    }
    const reasons = session.pendingDecision.reasons || [];
    for (const r of reasons.slice(0, 2)) {
      for (const l of wrapText(`- ${r}`, Math.max(8, innerW - 3))) {
        lines.push(` ${paint(l, STYLE.text)}`);
      }
    }
  }

  const files = session.files || [];
  if (files.length > 0) {
    lines.push("");
    lines.push(paint(` 文件变更 (${files.length})`, STYLE.bold, STYLE.textStrong));
    for (const file of files.slice(0, 4)) {
      const statAdd = paint(`+${file.additions ?? 0}`, STYLE.diffAdd);
      const statDel = paint(`-${file.deletions ?? 0}`, STYLE.diffDel);
      const tag = file.status === "A"
        ? paint("A", STYLE.diffAdd)
        : file.status === "D"
          ? paint("D", STYLE.diffDel)
          : paint("M", STYLE.fork);
      const pathMax = Math.max(8, innerW - 15);
      const filePath = truncateToWidth(file.path, pathMax, "...");
      lines.push(` ${tag} ${paint(filePath, STYLE.text)} ${statAdd}/${statDel}`);
    }
  }

  const diff = session.diff || [];
  if (diff.length > 0) {
    lines.push("");
    lines.push(paint(" 核心 Diff 片段 (按 2 展开完整 Diff)", STYLE.bold, STYLE.muted));
    for (const rawLine of diff.slice(0, maxDiffLines)) {
      const clipped = truncateToWidth(rawLine, Math.max(8, innerW - 2), "...");
      lines.push(` ${colorizeDiffLine(clipped)}`);
    }
  }

  return lines;
}

function renderWorkspace(uiState, width, height) {
  const session = getSelectedSession(uiState);
  if (!session) {
    return drawBox(
      "工作区",
      [
        "",
        paint("  当前没有可展示的会话。", STYLE.textStrong),
        paint("  1) 在项目中启动本地 Hoop 服务：node ./bin/hoop.mjs serve", STYLE.muted),
        paint("  2) 或直接运行内置演示模式：node ./bin/hoop.mjs tui --demo", STYLE.info)
      ],
      width,
      height
    );
  }

  const meta = statusMeta(session.status);
  const headerH = 3;
  const contentH = Math.max(6, height - headerH);

  const impactLabel = session.trajectory?.impact === "high"
    ? paint("高影响", STYLE.bold, STYLE.drift)
    : session.trajectory?.impact === "medium"
      ? paint("中影响", STYLE.fork)
      : paint("低影响", STYLE.muted);

  const headerBody = [
    ` ${paint(` ${meta.badge} `, STYLE.bold, meta.color, meta.bg)} ${paint(session.project, STYLE.bold, STYLE.textStrong)} / ${paint(session.title, STYLE.text)}  ${paint("|", STYLE.subtle)}  ${paint(session.host, STYLE.info)}  ${paint("|", STYLE.subtle)}  ${impactLabel}`
  ];
  const headerBox = drawBox("当前聚焦会话", headerBody, width, headerH, {
    borderStyle: session.status === "drift" ? STYLE.drift : STYLE.borderActive,
    rightMeta: session.pendingDecision ? "待拉回" : meta.short
  });

  // Wide terminal: side-by-side split comparison; narrow terminal: stacked comparison
  const sideBySide = width >= 68;
  let bodyRows = [];

  if (sideBySide) {
    const leftW = Math.floor((width - 1) * 0.45);
    const rightW = width - leftW - 1;
    const missionLines = buildMissionLines(session, leftW - 2);
    const agentLines = buildAgentLines(session, rightW - 2, Math.max(6, contentH - 12));

    const leftBox = drawBox("原话约束 (Mission)", missionLines, leftW, contentH, {
      borderStyle: STYLE.borderActive
    });
    const rightBox = drawBox("Agent 实际行动 & 文件变更", agentLines, rightW, contentH, {
      borderStyle: session.status === "drift" ? STYLE.drift : STYLE.border
    });

    for (let i = 0; i < contentH; i += 1) {
      bodyRows.push(`${leftBox[i]} ${rightBox[i]}`);
    }
  } else {
    const topH = Math.max(4, Math.floor(contentH * 0.44));
    const botH = Math.max(4, contentH - topH);
    const missionLines = buildMissionLines(session, width - 2);
    const agentLines = buildAgentLines(session, width - 2, Math.max(4, botH - 8));

    const topBox = drawBox("原话约束 (Mission)", missionLines, width, topH, {
      borderStyle: STYLE.borderActive
    });
    const botBox = drawBox("Agent 实际行动 & 文件变更", agentLines, width, botH, {
      borderStyle: session.status === "drift" ? STYLE.drift : STYLE.border
    });
    bodyRows = [...topBox, ...botBox];
  }

  return [...headerBox, ...bodyRows];
}

function renderDetailView(uiState, cols, height) {
  const session = getSelectedSession(uiState);
  const innerW = Math.max(12, cols - 2);
  const viewportH = Math.max(4, height - 2);

  if (!session) {
    return drawBox("完整详情", [paint(" 暂无会话可展开", STYLE.muted)], cols, height);
  }

  const meta = statusMeta(session.status);
  const allLines = [];

  allLines.push(
    ` ${paint(` ${meta.badge} `, STYLE.bold, meta.color, meta.bg)} ${paint(`${session.project} / ${session.title}`, STYLE.bold, STYLE.textStrong)}  ${paint(`(${session.host})`, STYLE.info)}`
  );
  allLines.push("");

  allLines.push(paint(" [1] 完整原话与硬性约束 (Mission)", STYLE.bold, STYLE.info));
  for (const l of wrapText(`原话：「${session.mission?.raw || "（无）"}」`, innerW - 3)) {
    allLines.push(`  ${paint(l, STYLE.textStrong)}`);
  }
  for (const c of session.mission?.constraints || []) {
    for (const l of wrapText(`- ${c}`, innerW - 3)) {
      allLines.push(`  ${paint(l, STYLE.text)}`);
    }
  }

  allLines.push("");
  allLines.push(paint(" [2] Agent 行动与偏航依据", STYLE.bold, meta.color));
  for (const l of wrapText(`当前行动：${session.trajectory?.summary || "（无）"}`, innerW - 3)) {
    allLines.push(`  ${paint(l, STYLE.text)}`);
  }
  if (session.pendingDecision) {
    for (const l of wrapText(`冲突说明：${session.pendingDecision.why || ""}`, innerW - 3)) {
      allLines.push(`  ${paint(l, meta.color)}`);
    }
    for (const r of session.pendingDecision.reasons || []) {
      for (const l of wrapText(`- ${r}`, innerW - 3)) {
        allLines.push(`  ${paint(l, STYLE.text)}`);
      }
    }
  }

  const files = session.files || [];
  if (files.length > 0) {
    allLines.push("");
    allLines.push(paint(` [3] 文件变更列表 (${files.length})`, STYLE.bold, STYLE.textStrong));
    for (const f of files) {
      allLines.push(
        `  ${paint(f.status || "M", STYLE.fork)} ${paint(f.path, STYLE.text)} ${paint(`+${f.additions ?? 0}`, STYLE.diffAdd)}/${paint(`-${f.deletions ?? 0}`, STYLE.diffDel)}`
      );
    }
  }

  const diff = session.diff || [];
  if (diff.length > 0) {
    allLines.push("");
    allLines.push(paint(` [4] 完整 Diff (${diff.length} 行)`, STYLE.bold, STYLE.textStrong));
    for (const rawLine of diff) {
      const clipped = truncateToWidth(rawLine, innerW - 3, "...");
      allLines.push(`  ${colorizeDiffLine(clipped)}`);
    }
  }

  const maxScroll = Math.max(0, allLines.length - viewportH);
  const start = Math.min(uiState.detailScroll, maxScroll);
  const visible = allLines.slice(start, start + viewportH);
  const endLine = Math.min(allLines.length, start + viewportH);

  return drawBox(
    "完整 Diff 与原话约束详情",
    visible,
    cols,
    height,
    {
      borderStyle: session.status === "drift" ? STYLE.drift : STYLE.borderActive,
      rightMeta: `行 ${start + 1}-${endLine}/${allLines.length} | j/k 滚动 | 2/Esc 返回`
    }
  );
}

function renderBottomBar(uiState, cols) {
  const msg = uiState.statusMessage || { text: "", tone: "info" };
  const toneColor =
    msg.tone === "ok"
      ? STYLE.aligned
      : msg.tone === "warn"
        ? STYLE.fork
        : msg.tone === "error"
          ? STYLE.drift
          : STYLE.muted;

  const feedbackLine = paint(
    fitLine(` ${msg.text}`, cols, "..."),
    toneColor,
    STYLE.barBg
  );

  if (uiState.inputMode) {
    const promptPrefix = paint(" 纠偏指令 > ", STYLE.bold, STYLE.info, STYLE.inputBg);
    const hint = paint("  [Enter] 发送  [Esc] 取消 ", STYLE.muted, STYLE.inputBg);
    const maxInputW = Math.max(8, cols - displayWidth(promptPrefix) - displayWidth(hint) - 2);
    const visibleInput = truncateToWidth(uiState.inputBuffer, maxInputW, "...");
    const cursor = paint("_", STYLE.bold, STYLE.textStrong, STYLE.inputBg);
    const inputPart = paint(visibleInput, STYLE.textStrong, STYLE.inputBg) + cursor;
    const fillW = Math.max(0, cols - displayWidth(promptPrefix) - displayWidth(inputPart) - displayWidth(hint));
    const inputLine = promptPrefix + inputPart + paint(" ".repeat(fillW), STYLE.inputBg) + hint;
    return [feedbackLine, fitLine(inputLine, cols, "")];
  }

  const keys = [
    `${paint("[j/k]", STYLE.bold, STYLE.textStrong, STYLE.barBg)} ${paint(uiState.view === "detail" ? "滚动" : "切换会话", STYLE.muted, STYLE.barBg)}`,
    `${paint("[1]", STYLE.bold, STYLE.drift, STYLE.barBg)} ${paint("一键拉回", STYLE.text, STYLE.barBg)}`,
    `${paint("[2]", STYLE.bold, STYLE.info, STYLE.barBg)} ${paint(uiState.view === "detail" ? "返回看板" : "完整Diff", STYLE.text, STYLE.barBg)}`,
    `${paint("[3/i]", STYLE.bold, STYLE.aligned, STYLE.barBg)} ${paint("内联纠偏", STYLE.text, STYLE.barBg)}`,
    `${paint("[q]", STYLE.bold, STYLE.muted, STYLE.barBg)} ${paint("退出", STYLE.muted, STYLE.barBg)}`
  ].join(paint("   ", STYLE.barBg));

  const keyLine = paint(" ", STYLE.barBg) + keys;
  const padW = Math.max(0, cols - displayWidth(keyLine));
  return [feedbackLine, fitLine(keyLine + paint(" ".repeat(padW), STYLE.barBg), cols, "")];
}

export function renderFrame(uiState, options = {}) {
  const cols = Math.max(40, Math.floor(options.cols || process.stdout.columns || 120));
  const rows = Math.max(14, Math.floor(options.rows || process.stdout.rows || 34));
  const now = options.now || new Date();

  const topLine = renderTopBar(uiState, cols, now);
  const bodyH = Math.max(8, rows - 3);
  const bottomLines = renderBottomBar(uiState, cols);

  let middleLines = [];
  if (uiState.view === "detail") {
    middleLines = renderDetailView(uiState, cols, bodyH);
  } else {
    const sidebarW = Math.max(24, Math.min(34, Math.floor(cols * 0.27)));
    const workspaceW = Math.max(20, cols - sidebarW - 1);
    const leftLines = renderSidebar(uiState, sidebarW, bodyH);
    const rightLines = renderWorkspace(uiState, workspaceW, bodyH);
    for (let i = 0; i < bodyH; i += 1) {
      middleLines.push(`${leftLines[i]} ${rightLines[i]}`);
    }
  }

  return [topLine, ...middleLines, ...bottomLines].join("\n") + STYLE.reset;
}
