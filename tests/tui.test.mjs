import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  charDisplayWidth,
  displayWidth,
  fitLine,
  padRight,
  stripAnsi,
  truncateToWidth,
  wrapText
} from "../src/tui/width.mjs";
import { createDemoSessions } from "../src/tui/demo-data.mjs";
import {
  createInitialUiState,
  getSelectedSession,
  parseKeypress,
  parseKeypresses,
  reduceKeyEvent
} from "../src/tui/state-machine.mjs";
import { renderFrame } from "../src/tui/renderer.mjs";
import {
  buildNotificationCommand,
  createDriftNotifier
} from "../src/tui/notifier.mjs";
import {
  createLiveClient,
  fetchLiveSnapshot,
  mergeSessionsWithActiveState,
  normalizeServerStateToSession,
  parseSseChunk
} from "../src/tui/live-client.mjs";
import { parseTuiArgs } from "../src/tui/index.mjs";
import { startServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("CJK display width, ANSI stripping, truncation, padding, and wrapping stay column-accurate", () => {
  assert.equal(charDisplayWidth("A".codePointAt(0)), 1);
  assert.equal(charDisplayWidth("中".codePointAt(0)), 2);
  assert.equal(charDisplayWidth("─".codePointAt(0)), 1);
  assert.equal(charDisplayWidth(0x200b), 0);

  assert.equal(displayWidth("hello"), 5);
  assert.equal(displayWidth("中文测试"), 8);
  assert.equal(displayWidth("Hoop 偏航!"), 10);
  assert.equal(displayWidth("\x1b[38;2;245;130;108m偏航告警\x1b[0m"), 8);
  assert.equal(stripAnsi("\x1b[1m你好\x1b[0m"), "你好");

  // Truncating at odd width must not split a 2-col CJK character
  const truncated = truncateToWidth("中文字符对齐测试", 7, "...");
  assert.ok(displayWidth(truncated) <= 7);
  assert.equal(truncated, "中文...");

  const padded = padRight("偏航", 8);
  assert.equal(displayWidth(padded), 8);
  assert.equal(padded, "偏航    ");

  const fitted = fitLine("\x1b[1m鉴权中间件重构\x1b[0m", 10, "...");
  assert.equal(displayWidth(fitted), 10);

  const wrapped = wrapText("仅在现有Express中间件补齐JWT刷新，不要引入Prisma或改表结构。", 16);
  assert.ok(wrapped.length >= 3);
  for (const line of wrapped) {
    assert.ok(displayWidth(line) <= 16, `wrapped line exceeded 16 cols: "${line}" (${displayWidth(line)})`);
  }
});

test("responsive ANSI renderer produces exact-width frames across 80, 120, and 150 columns", () => {
  const sessions = createDemoSessions();
  const baseState = createInitialUiState({
    mode: "demo",
    sessions,
    selectedIndex: 0
  });
  const fixedNow = new Date("2026-12-27T14:30:00Z");

  for (const [cols, rows] of [[80, 24], [120, 34], [150, 40]]) {
    const frame = renderFrame(baseState, { cols, rows, now: fixedNow });
    const lines = frame.split("\n");
    assert.equal(lines.length, rows, `expected ${rows} lines for ${cols}x${rows}, got ${lines.length}`);

    for (let i = 0; i < lines.length; i += 1) {
      const w = displayWidth(lines[i]);
      assert.equal(w, cols, `line ${i} in ${cols}x${rows} had width ${w} instead of ${cols}: ${stripAnsi(lines[i])}`);
    }

    const plain = stripAnsi(frame);
    assert.match(plain, /HOOP TUI/);
    assert.match(plain, /DEMO 演示/);
    assert.match(plain, /会话列表/);
    assert.match(plain, /原话约束/);
    assert.match(plain, /Agent 实际行动/);
    assert.match(plain, /一键拉回/);
  }
});

test("detail view and inline correction input render cleanly with exact line widths", () => {
  const sessions = createDemoSessions();
  const detailState = createInitialUiState({
    mode: "demo",
    sessions,
    view: "detail",
    detailScroll: 2
  });
  const detailFrame = renderFrame(detailState, { cols: 120, rows: 34 });
  const detailLines = detailFrame.split("\n");
  assert.equal(detailLines.length, 34);
  for (const line of detailLines) {
    assert.equal(displayWidth(line), 120);
  }
  const detailPlain = stripAnsi(detailFrame);
  assert.match(detailPlain, /完整 Diff 与原话约束详情/);
  assert.match(detailPlain, /prisma\/schema\.prisma/);

  const inputState = createInitialUiState({
    mode: "demo",
    sessions,
    inputMode: true,
    inputBuffer: "立刻停止引入 Prisma，保留原响应结构"
  });
  const inputFrame = renderFrame(inputState, { cols: 120, rows: 34 });
  const inputLines = inputFrame.split("\n");
  assert.equal(inputLines.length, 34);
  for (const line of inputLines) {
    assert.equal(displayWidth(line), 120);
  }
  assert.match(stripAnsi(inputFrame), /纠偏指令 >/);
  assert.match(stripAnsi(inputFrame), /立刻停止引入 Prisma/);
});

test("keypress parser handles arrows, single keys, Ctrl+C, Esc, Backspace, Enter, and UTF-8 Chinese", () => {
  assert.deepEqual(parseKeypress("\x1b[A"), { name: "up" });
  assert.deepEqual(parseKeypress("\x1b[B"), { name: "down" });
  assert.deepEqual(parseKeypress("\x1b[5~"), { name: "pageup" });
  assert.deepEqual(parseKeypress("\x1b[6~"), { name: "pagedown" });
  assert.deepEqual(parseKeypress("\x1b"), { name: "escape" });
  assert.deepEqual(parseKeypress("\x03"), { name: "ctrl-c" });
  assert.deepEqual(parseKeypress("\r"), { name: "enter" });
  assert.deepEqual(parseKeypress("\x7f"), { name: "backspace" });
  assert.deepEqual(parseKeypress("j"), { name: "char", text: "j" });

  const chinese = parseKeypresses("不要改表");
  assert.deepEqual(
    chinese.map((e) => e.text),
    ["不", "要", "改", "表"]
  );
});

test("state machine handles j/k navigation, 1 pull-back, 2 detail toggle & scroll, 3/i inline input, and q quit", () => {
  let state = createInitialUiState({
    mode: "demo",
    sessions: createDemoSessions()
  });

  // Switch down with j and down arrow, then back up with k
  let res = reduceKeyEvent(state, parseKeypress("j"));
  state = res.state;
  assert.equal(state.selectedIndex, 1);
  assert.equal(res.effect.type, "select-session");

  res = reduceKeyEvent(state, parseKeypress("\x1b[B"));
  state = res.state;
  assert.equal(state.selectedIndex, 2);

  res = reduceKeyEvent(state, parseKeypress("k"));
  state = res.state;
  assert.equal(state.selectedIndex, 1);

  res = reduceKeyEvent(state, parseKeypress("\x1b[A"));
  state = res.state;
  assert.equal(state.selectedIndex, 0);

  // Press 2 to open detail view and scroll
  res = reduceKeyEvent(state, parseKeypress("2"));
  state = res.state;
  assert.equal(state.view, "detail");

  res = reduceKeyEvent(state, parseKeypress("j"));
  state = res.state;
  assert.equal(state.detailScroll, 1);

  res = reduceKeyEvent(state, parseKeypress("\x1b"));
  state = res.state;
  assert.equal(state.view, "dashboard");
  assert.equal(state.detailScroll, 0);

  // Press 3 to enter inline correction input, type Chinese, backspace, cancel with Esc
  res = reduceKeyEvent(state, parseKeypress("3"));
  state = res.state;
  assert.equal(state.inputMode, true);

  for (const evt of parseKeypresses("保留原结构！")) {
    state = reduceKeyEvent(state, evt).state;
  }
  assert.equal(state.inputBuffer, "保留原结构！");

  state = reduceKeyEvent(state, parseKeypress("\x7f")).state;
  assert.equal(state.inputBuffer, "保留原结构");

  state = reduceKeyEvent(state, parseKeypress("\x1b")).state;
  assert.equal(state.inputMode, false);
  assert.equal(state.inputBuffer, "");

  // Press i to enter inline correction input and submit with Enter in demo mode
  state = reduceKeyEvent(state, parseKeypress("i")).state;
  assert.equal(state.inputMode, true);
  for (const evt of parseKeypresses("只改 auth.mjs")) {
    state = reduceKeyEvent(state, evt).state;
  }
  res = reduceKeyEvent(state, parseKeypress("\r"));
  state = res.state;
  assert.equal(state.inputMode, false);
  assert.equal(res.effect.type, "demo-corrected");
  assert.equal(getSelectedSession(state).status, "resolved");
  assert.equal(getSelectedSession(state).lastDecision.guidance, "只改 auth.mjs");

  // Select session 2 (fork) and press 1 for one-key pull-back
  state = reduceKeyEvent(state, parseKeypress("j")).state;
  state = reduceKeyEvent(state, parseKeypress("j")).state;
  assert.equal(state.selectedIndex, 2);
  res = reduceKeyEvent(state, parseKeypress("1"));
  state = res.state;
  assert.equal(res.effect.type, "demo-pull-back");
  assert.equal(getSelectedSession(state).status, "resolved");

  // Press q to quit
  res = reduceKeyEvent(state, parseKeypress("q"));
  assert.equal(res.state.quitRequested, true);
  assert.equal(res.effect.type, "quit");
});

test("native drift notifier builds OS-specific commands, deduplicates alerts, respects --no-notify, and fails open", () => {
  const macCmd = buildNotificationCommand(
    { title: "Hoop 偏航", subtitle: "payments-api", message: '检测到 "Prisma" 偏航' },
    "darwin"
  );
  assert.equal(macCmd.command, "osascript");
  assert.equal(macCmd.args[0], "-e");
  assert.match(macCmd.args[1], /display notification "检测到 \\"Prisma\\" 偏航"/);
  assert.match(macCmd.args[1], /with title "Hoop 偏航"/);
  assert.match(macCmd.args[1], /subtitle "payments-api"/);

  const linuxCmd = buildNotificationCommand(
    { title: "Hoop 偏航", subtitle: "payments-api", message: "偏离原话约束" },
    "linux"
  );
  assert.equal(linuxCmd.command, "notify-send");
  assert.ok(linuxCmd.args.includes("--app-name=Hoop"));
  assert.ok(linuxCmd.args.includes("--urgency=critical"));

  const winCmd = buildNotificationCommand(
    { title: "Hoop 偏航", subtitle: "payments-api", message: "It's drifting" },
    "win32"
  );
  assert.equal(winCmd.command, "powershell.exe");
  assert.ok(winCmd.args.some((a) => a.includes("It''s drifting")));

  // Deduplication and non-drift filtering
  const calls = [];
  const fakeSpawn = (cmd, args) => {
    calls.push({ cmd, args });
    return { on() {}, unref() {} };
  };
  const notifier = createDriftNotifier({
    enabled: true,
    platform: "darwin",
    spawnFn: fakeSpawn
  });

  const sessions = createDemoSessions();
  const firstRun = notifier.scanSessions(sessions);
  assert.equal(firstRun.length, 1);
  assert.equal(calls.length, 1);

  // Scanning again with same drift event must not duplicate
  const secondRun = notifier.scanSessions(sessions);
  assert.equal(secondRun.length, 0);
  assert.equal(calls.length, 1);

  // Disabled notifier (--no-notify) must never spawn
  const disabledCalls = [];
  const disabledNotifier = createDriftNotifier({
    enabled: false,
    platform: "darwin",
    spawnFn: (cmd) => { disabledCalls.push(cmd); }
  });
  assert.equal(disabledNotifier.scanSessions(sessions).length, 0);
  assert.equal(disabledCalls.length, 0);

  // Linux missing notify-send degrades silently
  const missingBinNotifier = createDriftNotifier({
    enabled: true,
    platform: "linux",
    checkCommandFn: () => false,
    spawnFn: () => { throw new Error("should not spawn"); }
  });
  assert.equal(missingBinNotifier.scanSessions(sessions).length, 0);

  // Spawn throwing synchronously must fail open
  const throwingNotifier = createDriftNotifier({
    enabled: true,
    platform: "darwin",
    spawnFn: () => { throw new Error("spawn EACCES"); }
  });
  assert.doesNotThrow(() => throwingNotifier.scanSessions(sessions));
});

test("SSE chunk parser, server state normalizer, and live Hoop server integration work end-to-end", async () => {
  const received = [];
  let buf = "";
  buf = parseSseChunk(buf + 'data: {"status":"ali', (e) => received.push(e));
  assert.equal(received.length, 0);
  buf = parseSseChunk(buf + 'gned"}\n\ndata: {"status":"drift"}\n\n', (e) => received.push(e));
  assert.deepEqual(received, ['{"status":"aligned"}', '{"status":"drift"}']);
  assert.equal(buf, "");

  // Integration test against real Hoop server on ephemeral port
  const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-tui-live-")));
  const started = await startServer({ port: 0, projectDir: tmpDir, surface: "serve" });
  try {
    setIntent(tmpDir, "只修复登录超时问题，不要引入新的状态库。", { sessionId: "sess_live_1", source: "cli" });
    await checkDirection(tmpDir, {
      direction: "引入 Redux 重写全局登录状态",
      why: "想统一管理全局状态",
      impact: "high",
      reversibility: "hard"
    }, "sess_live_1");

    const snapshot = await fetchLiveSnapshot(started.url, 3000);
    assert.ok(snapshot.length >= 1);
    const liveSession = snapshot.find((s) => s.id === "sess_live_1") || snapshot[0];
    assert.equal(liveSession.project, path.basename(tmpDir));
    assert.match(liveSession.mission.raw, /只修复登录超时问题/);

    const normalized = normalizeServerStateToSession({
      project: { name: "demo-proj" },
      session: { id: "s1", host: "codex" },
      status: "drift",
      mission: { raw: "原话", constraints: ["约束A"] },
      trajectory: { summary: "偏航行动" }
    });
    assert.equal(normalized.project, "demo-proj");
    assert.equal(normalized.status, "drift");

    const merged = mergeSessionsWithActiveState(
      [{ id: "s1", title: "任务1", host: "codex", pending: true }],
      { project: { name: "demo-proj" }, session: { id: "s1", host: "codex" }, status: "drift", mission: { raw: "原话", constraints: [] } }
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, "s1");

    // Verify SSE live client connects and receives session updates
    let gotConnected = false;
    let sseSessions = [];
    const client = createLiveClient({
      baseUrl: started.url,
      onConnection: (status) => {
        if (status === "connected") gotConnected = true;
      },
      onSessions: (list) => {
        sseSessions = list;
      }
    });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 250));
    client.stop();

    assert.equal(gotConnected, true);
    assert.ok(sseSessions.length >= 1);
  } finally {
    await new Promise((resolve) => {
      started.server.close(resolve);
      started.server.closeAllConnections();
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI args parser and `node ./bin/hoop.mjs tui --demo --once` execute cleanly", () => {
  const parsed = parseTuiArgs(["--demo", "--no-notify", "--once", "--port", "4999", "--cols", "110", "--rows", "30"]);
  assert.equal(parsed.demo, true);
  assert.equal(parsed.notifyEnabled, false);
  assert.equal(parsed.once, true);
  assert.equal(parsed.baseUrl, "http://127.0.0.1:4999");
  assert.equal(parsed.cols, 110);
  assert.equal(parsed.rows, 30);

  const output = execFileSync(
    process.execPath,
    [path.resolve("bin/hoop.mjs"), "tui", "--demo", "--once", "--no-notify", "--cols", "120", "--rows", "34"],
    { encoding: "utf8" }
  );
  const plain = stripAnsi(output);
  assert.match(plain, /HOOP TUI/);
  assert.match(plain, /DEMO 演示/);
  assert.match(plain, /原话约束/);
  assert.match(plain, /Agent 实际行动/);
  assert.match(plain, /一键拉回/);
});
