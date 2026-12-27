export function createInitialUiState(options = {}) {
  const sessions = Array.isArray(options.sessions) ? options.sessions : [];
  const selectedIndex = Math.max(
    0,
    Math.min(Math.max(0, sessions.length - 1), Number(options.selectedIndex || 0))
  );
  return {
    mode: options.mode === "live" ? "live" : "demo",
    connection: options.connection || (options.mode === "live" ? "connecting" : "demo"),
    sessions,
    selectedIndex,
    view: options.view === "detail" ? "detail" : "dashboard",
    detailScroll: Math.max(0, Number(options.detailScroll || 0)),
    inputMode: Boolean(options.inputMode),
    inputBuffer: String(options.inputBuffer || ""),
    notifyEnabled: options.notifyEnabled !== false,
    statusMessage: options.statusMessage || {
      text: options.mode === "live"
        ? "正在连接本地 Hoop 实时事件流..."
        : "演示模式已就绪 · 按 1 一键拉回，按 2 展开完整 Diff，按 3/i 内联纠偏",
      tone: "info",
      at: Date.now()
    },
    quitRequested: false
  };
}

export function parseKeypresses(chunk) {
  const input = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk ?? "");
  if (!input) return [];

  const events = [];
  let i = 0;

  while (i < input.length) {
    const rest = input.slice(i);

    if (rest.startsWith("\x1b[A") || rest.startsWith("\x1bOA")) {
      events.push({ name: "up" });
      i += 3;
      continue;
    }
    if (rest.startsWith("\x1b[B") || rest.startsWith("\x1bOB")) {
      events.push({ name: "down" });
      i += 3;
      continue;
    }
    if (rest.startsWith("\x1b[5~")) {
      events.push({ name: "pageup" });
      i += 4;
      continue;
    }
    if (rest.startsWith("\x1b[6~")) {
      events.push({ name: "pagedown" });
      i += 4;
      continue;
    }
    if (rest.startsWith("\x1b[")) {
      const match = /^\x1b\[[0-9;?]*[ -/]*[@-~]/.exec(rest);
      if (match) {
        i += match[0].length;
        continue;
      }
    }

    const ch = input[i];
    if (ch === "\x03") {
      events.push({ name: "ctrl-c" });
      i += 1;
    } else if (ch === "\x1b") {
      events.push({ name: "escape" });
      i += 1;
    } else if (ch === "\r" || ch === "\n") {
      events.push({ name: "enter" });
      i += 1;
    } else if (ch === "\x7f" || ch === "\x08") {
      events.push({ name: "backspace" });
      i += 1;
    } else {
      const cp = input.codePointAt(i);
      const glyph = String.fromCodePoint(cp);
      if (cp >= 0x20) {
        events.push({ name: "char", text: glyph });
      }
      i += glyph.length;
    }
  }

  return events;
}

export function parseKeypress(chunk) {
  return parseKeypresses(chunk)[0] || null;
}

export function getSelectedSession(uiState) {
  if (!uiState?.sessions?.length) return null;
  const idx = Math.max(0, Math.min(uiState.sessions.length - 1, uiState.selectedIndex));
  return uiState.sessions[idx] || null;
}

export function applyDemoCorrection(uiState, instruction = "") {
  const selected = getSelectedSession(uiState);
  if (!selected) {
    return {
      ...uiState,
      statusMessage: { text: "当前没有可纠偏的会话。", tone: "warn", at: Date.now() }
    };
  }

  const guidance = String(instruction || "").trim() ||
    selected.pendingDecision?.instructions?.stay ||
    `请按原话约束继续：${selected.mission?.summary || selected.mission?.raw}`;

  const nowIso = new Date().toISOString();
  const nextSessions = uiState.sessions.map((item, idx) => {
    if (idx !== uiState.selectedIndex) return item;
    return {
      ...item,
      status: "resolved",
      activity: "running",
      updatedAt: nowIso,
      pendingDecision: null,
      trajectory: {
        ...item.trajectory,
        summary: `已收到拉回指令，正在回退偏航改动并回归原话约束`,
        rationale: guidance
      },
      lastDecision: {
        action: "stay",
        guidance,
        at: nowIso
      },
      timeline: [
        ...(item.timeline || []),
        {
          at: nowIso,
          type: "decision",
          title: instruction ? "发送内联纠偏指令" : "一键拉回原方向",
          detail: guidance
        }
      ]
    };
  });

  return {
    ...uiState,
    sessions: nextSessions,
    inputMode: false,
    inputBuffer: "",
    statusMessage: {
      text: instruction
        ? `已向「${selected.title}」发送内联纠偏指令并更新状态`
        : `已一键拉回「${selected.title}」并记录纠偏动作`,
      tone: "ok",
      at: Date.now()
    }
  };
}

export function updateSessions(uiState, sessions) {
  const prevSelected = getSelectedSession(uiState);
  const nextList = Array.isArray(sessions) ? sessions : [];
  let nextIndex = 0;

  if (prevSelected && nextList.length > 0) {
    const found = nextList.findIndex((s) => s.id === prevSelected.id);
    nextIndex = found >= 0 ? found : Math.min(uiState.selectedIndex, nextList.length - 1);
  }

  return {
    ...uiState,
    sessions: nextList,
    selectedIndex: Math.max(0, nextIndex)
  };
}

export function reduceKeyEvent(uiState, keyEvent) {
  if (!keyEvent) return { state: uiState, effect: null };

  // Inline correction input mode
  if (uiState.inputMode) {
    if (keyEvent.name === "ctrl-c") {
      return {
        state: { ...uiState, quitRequested: true },
        effect: { type: "quit" }
      };
    }
    if (keyEvent.name === "escape") {
      return {
        state: {
          ...uiState,
          inputMode: false,
          inputBuffer: "",
          statusMessage: { text: "已取消内联纠偏输入", tone: "info", at: Date.now() }
        },
        effect: null
      };
    }
    if (keyEvent.name === "backspace") {
      const chars = Array.from(uiState.inputBuffer);
      chars.pop();
      return {
        state: { ...uiState, inputBuffer: chars.join("") },
        effect: null
      };
    }
    if (keyEvent.name === "enter") {
      const text = uiState.inputBuffer.trim();
      if (!text) {
        return {
          state: {
            ...uiState,
            inputMode: false,
            inputBuffer: "",
            statusMessage: { text: "未输入内容，已退出内联纠偏模式", tone: "warn", at: Date.now() }
          },
          effect: null
        };
      }
      const session = getSelectedSession(uiState);
      if (uiState.mode === "demo") {
        return {
          state: applyDemoCorrection(uiState, text),
          effect: { type: "demo-corrected", session, text }
        };
      }
      return {
        state: {
          ...uiState,
          inputMode: false,
          inputBuffer: "",
          statusMessage: { text: "正在发送内联纠偏指令...", tone: "info", at: Date.now() }
        },
        effect: { type: "inline-correct", session, text }
      };
    }
    if (keyEvent.name === "char") {
      return {
        state: { ...uiState, inputBuffer: uiState.inputBuffer + keyEvent.text },
        effect: null
      };
    }
    return { state: uiState, effect: null };
  }

  // Normal navigation & action mode
  if (keyEvent.name === "ctrl-c" || (keyEvent.name === "char" && keyEvent.text === "q")) {
    return {
      state: { ...uiState, quitRequested: true },
      effect: { type: "quit" }
    };
  }

  if (keyEvent.name === "escape" && uiState.view === "detail") {
    return {
      state: {
        ...uiState,
        view: "dashboard",
        detailScroll: 0,
        statusMessage: { text: "已返回主看板分栏视图", tone: "info", at: Date.now() }
      },
      effect: null
    };
  }

  const isDown = keyEvent.name === "down" || (keyEvent.name === "char" && keyEvent.text === "j");
  const isUp = keyEvent.name === "up" || (keyEvent.name === "char" && keyEvent.text === "k");

  if (isDown || isUp) {
    if (uiState.view === "detail") {
      const delta = isDown ? 1 : -1;
      return {
        state: { ...uiState, detailScroll: Math.max(0, uiState.detailScroll + delta) },
        effect: null
      };
    }

    if (uiState.sessions.length === 0) return { state: uiState, effect: null };
    const delta = isDown ? 1 : -1;
    const nextIndex = Math.max(0, Math.min(uiState.sessions.length - 1, uiState.selectedIndex + delta));
    if (nextIndex === uiState.selectedIndex) return { state: uiState, effect: null };
    const nextState = {
      ...uiState,
      selectedIndex: nextIndex,
      detailScroll: 0
    };
    return {
      state: nextState,
      effect: { type: "select-session", session: nextState.sessions[nextIndex] }
    };
  }

  if (keyEvent.name === "pagedown" && uiState.view === "detail") {
    return { state: { ...uiState, detailScroll: uiState.detailScroll + 8 }, effect: null };
  }
  if (keyEvent.name === "pageup" && uiState.view === "detail") {
    return { state: { ...uiState, detailScroll: Math.max(0, uiState.detailScroll - 8) }, effect: null };
  }

  if (keyEvent.name === "char" && keyEvent.text === "1") {
    const session = getSelectedSession(uiState);
    if (uiState.mode === "demo") {
      return {
        state: applyDemoCorrection(uiState, ""),
        effect: { type: "demo-pull-back", session }
      };
    }
    return {
      state: {
        ...uiState,
        statusMessage: { text: "正在执行一键拉回...", tone: "info", at: Date.now() }
      },
      effect: { type: "pull-back", session }
    };
  }

  if (keyEvent.name === "char" && keyEvent.text === "2") {
    const nextView = uiState.view === "detail" ? "dashboard" : "detail";
    return {
      state: {
        ...uiState,
        view: nextView,
        detailScroll: 0,
        statusMessage: {
          text: nextView === "detail"
            ? "已展开完整 Diff 与原话约束视图 · j/k 或 ↑/↓ 滚动，按 2 或 Esc 返回"
            : "已收起完整视图，返回主看板",
          tone: "info",
          at: Date.now()
        }
      },
      effect: null
    };
  }

  if (keyEvent.name === "char" && (keyEvent.text === "3" || keyEvent.text === "i")) {
    const session = getSelectedSession(uiState);
    if (!session) {
      return {
        state: {
          ...uiState,
          statusMessage: { text: "当前无可用会话，无法进入内联纠偏模式", tone: "warn", at: Date.now() }
        },
        effect: null
      };
    }
    return {
      state: {
        ...uiState,
        inputMode: true,
        inputBuffer: "",
        statusMessage: {
          text: `内联纠偏目标：「${session.title}」· 输入指令后按 Enter 发送，Esc 取消`,
          tone: "info",
          at: Date.now()
        }
      },
      effect: null
    };
  }

  return { state: uiState, effect: null };
}
