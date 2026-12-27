import { hasFlag, parseFlag } from "../core/utils.mjs";
import { CTRL } from "./ansi.mjs";
import { createDemoSessions } from "./demo-data.mjs";
import { createLiveClient, fetchLiveSnapshot } from "./live-client.mjs";
import { createDriftNotifier } from "./notifier.mjs";
import { renderFrame } from "./renderer.mjs";
import {
  createInitialUiState,
  parseKeypresses,
  reduceKeyEvent,
  updateSessions
} from "./state-machine.mjs";

export function parseTuiArgs(args = []) {
  const demo = hasFlag(args, "--demo");
  const once = hasFlag(args, "--once") || hasFlag(args, "--snapshot");
  const notifyEnabled = !hasFlag(args, "--no-notify");
  const portRaw = parseFlag(args, "--port", process.env.HOOP_PORT || 4317);
  const port = Number(portRaw) || 4317;
  const urlFlag = parseFlag(args, "--url", "");
  const baseUrl = typeof urlFlag === "string" && urlFlag
    ? urlFlag
    : `http://127.0.0.1:${port}`;

  const colsFlag = Number(parseFlag(args, "--cols", 0));
  const rowsFlag = Number(parseFlag(args, "--rows", 0));
  const viewFlag = parseFlag(args, "--view", "dashboard");
  const selectFlag = Number(parseFlag(args, "--select", 0));
  const inputFlag = parseFlag(args, "--input", "");

  return {
    demo,
    once,
    notifyEnabled,
    port,
    baseUrl,
    cols: colsFlag > 0 ? colsFlag : (process.stdout.columns || 120),
    rows: rowsFlag > 0 ? rowsFlag : (process.stdout.rows || 34),
    view: viewFlag === "detail" ? "detail" : "dashboard",
    selectedIndex: Number.isFinite(selectFlag) ? selectFlag : 0,
    inputMode: typeof inputFlag === "string" && inputFlag.length > 0 ? true : hasFlag(args, "--inline-input"),
    inputBuffer: typeof inputFlag === "string" ? inputFlag : ""
  };
}

export async function runTui(args = []) {
  const opts = parseTuiArgs(args);

  // Non-interactive single-frame snapshot mode (for verification, CI, piping)
  if (opts.once) {
    let sessions = [];
    let connection = "demo";
    let statusMessage = null;

    if (opts.demo) {
      sessions = createDemoSessions();
      connection = "demo";
    } else {
      try {
        sessions = await fetchLiveSnapshot(opts.baseUrl, 2000);
        connection = "connected";
        statusMessage = {
          text: `已连接 ${opts.baseUrl} · 快照模式输出`,
          tone: "ok",
          at: Date.now()
        };
      } catch (error) {
        sessions = [];
        connection = "disconnected";
        statusMessage = {
          text: `未连接到 ${opts.baseUrl}（${error.message}）· 可先运行 hoop serve 或使用 --demo`,
          tone: "warn",
          at: Date.now()
        };
      }
    }

    const uiState = createInitialUiState({
      mode: opts.demo ? "demo" : "live",
      connection,
      sessions,
      selectedIndex: opts.selectedIndex,
      view: opts.view,
      inputMode: opts.inputMode,
      inputBuffer: opts.inputBuffer,
      notifyEnabled: opts.notifyEnabled,
      ...(statusMessage ? { statusMessage } : {})
    });

    const frame = renderFrame(uiState, { cols: opts.cols, rows: opts.rows });
    process.stdout.write(`${frame}\n`);
    return;
  }

  // Interactive Alternate-Screen TUI mode
  let uiState = createInitialUiState({
    mode: opts.demo ? "demo" : "live",
    connection: opts.demo ? "demo" : "connecting",
    sessions: opts.demo ? createDemoSessions() : [],
    selectedIndex: opts.selectedIndex,
    view: opts.view,
    inputMode: opts.inputMode,
    inputBuffer: opts.inputBuffer,
    notifyEnabled: opts.notifyEnabled
  });

  const notifier = createDriftNotifier({ enabled: opts.notifyEnabled });
  let liveClient = null;
  let cleanedUp = false;
  let clockTimer = null;

  function draw() {
    if (cleanedUp) return;
    const cols = process.stdout.columns || opts.cols;
    const rows = process.stdout.rows || opts.rows;
    const frame = renderFrame(uiState, { cols, rows });
    process.stdout.write(`${CTRL.CLEAR_HOME}${frame}`);
  }

  function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    if (clockTimer) clearInterval(clockTimer);
    if (liveClient) liveClient.stop();
    process.stdout.off("resize", onResize);
    process.stdin.off("data", onStdinData);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("SIGWINCH", onResize);
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
    process.stdin.pause();
    process.stdout.write(`${CTRL.RESET}${CTRL.SHOW_CURSOR}${CTRL.EXIT_ALT}`);
  }

  function onResize() {
    draw();
  }

  function onSignal() {
    cleanup();
    process.exit(0);
  }

  async function handleEffect(effect) {
    if (!effect) return;
    if (effect.type === "quit") {
      cleanup();
      process.exit(0);
      return;
    }
    if (!liveClient) return;

    if (effect.type === "select-session") {
      await liveClient.selectSession(effect.session);
    } else if (effect.type === "pull-back") {
      const res = await liveClient.pullBack(effect.session);
      uiState = {
        ...uiState,
        statusMessage: { text: res.message, tone: res.ok ? "ok" : "warn", at: Date.now() }
      };
      draw();
    } else if (effect.type === "inline-correct") {
      const res = await liveClient.sendInlineCorrection(effect.session, effect.text);
      uiState = {
        ...uiState,
        statusMessage: { text: res.message, tone: res.ok ? "ok" : "warn", at: Date.now() }
      };
      draw();
    }
  }

  function onStdinData(chunk) {
    const events = parseKeypresses(chunk);
    for (const evt of events) {
      const { state: nextState, effect } = reduceKeyEvent(uiState, evt);
      uiState = nextState;
      draw();
      if (effect) {
        void handleEffect(effect);
        if (effect.type === "quit") return;
      }
    }
  }

  // Enter Alt-Screen & Raw Mode
  process.stdout.write(`${CTRL.ENTER_ALT}${CTRL.HIDE_CURSOR}`);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.on("data", onStdinData);
  process.stdout.on("resize", onResize);
  process.on("SIGWINCH", onResize);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.once("exit", cleanup);

  if (opts.demo) {
    notifier.scanSessions(uiState.sessions);
  } else {
    liveClient = createLiveClient({
      baseUrl: opts.baseUrl,
      onConnection: (status) => {
        uiState = {
          ...uiState,
          connection: status,
          statusMessage: status === "connected"
            ? { text: `已连接 ${opts.baseUrl} 实时 SSE 流`, tone: "ok", at: Date.now() }
            : status === "reconnecting"
              ? { text: `SSE 连接中断，正在自动重连 ${opts.baseUrl}...`, tone: "warn", at: Date.now() }
              : uiState.statusMessage
        };
        draw();
      },
      onSessions: (sessions) => {
        uiState = updateSessions(uiState, sessions);
        notifier.scanSessions(sessions);
        draw();
      }
    });
    liveClient.start();
  }

  draw();
  clockTimer = setInterval(draw, 1000);
  clockTimer.unref?.();

  // Keep process alive until quit
  await new Promise(() => {});
}
