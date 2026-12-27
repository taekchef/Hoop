import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("spacious inspector routes, /api/config preferences, /api/events SSE, and enriched /api/sessions", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-inspector-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body) => fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  // 1. Inspector routes serve spacious inspector HTML with no-store
  for (const route of ["/", "/inspector", "/inspector.html"]) {
    const res = await fetch(base + route);
    assert.equal(res.status, 200, `${route} should return 200`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const html = await res.text();
    assert.match(html, /Hoop Inspector/);
    assert.match(html, /id="steeringNote"/);
    assert.match(html, /id="settingsView"/);
  }
  assert.equal((await fetch(`${base}/inspector.css`)).status, 200);
  assert.equal((await fetch(`${base}/inspector.js`)).status, 200);

  // 2. /api/config reads defaults and persists preferences to .hoop/preferences.json
  const initialConfig = await fetch(`${base}/api/config`).then((r) => r.json());
  assert.equal(initialConfig.preferences.menuBarIcon, true);
  assert.equal(initialConfig.preferences.nativeNotifications, true);
  assert.equal(initialConfig.preferences.shortcut, "⌘⇧H");

  const updatedConfig = await post("/api/config", {
    preferences: { menuBarIcon: true, nativeNotifications: false }
  }).then((r) => r.json());
  assert.equal(updatedConfig.preferences.nativeNotifications, false);
  const savedPrefs = JSON.parse(fs.readFileSync(path.join(root, ".hoop", "preferences.json"), "utf8"));
  assert.equal(savedPrefs.nativeNotifications, false);

  // 3. Multi-session state with files, diff, and timeline metadata
  setIntent(root, "只重构 src/auth.mjs 中的 token 解析，不要修改 session cookie。", { sessionId: "auth-refactor" });
  const checked = await checkDirection(root, {
    direction: "在 src/session.mjs 中引入 cookie-parser 中间件",
    why: "修改了未授权文件并新增外部依赖",
    impact: "high",
    reversibility: "hard",
    files: ["src/session.mjs", "package.json"],
    diff: [{
      file: "src/session.mjs",
      added: 2,
      removed: 0,
      lines: [
        { type: "context", text: "  import { verifyToken } from './auth.mjs';" },
        { type: "add", text: "+ import cookieParser from 'cookie-parser';" }
      ]
    }]
  }, "auth-refactor");

  assert.deepEqual(checked.state.trajectory.files, ["src/session.mjs", "package.json"]);
  assert.equal(checked.state.trajectory.diff.length, 1);
  assert.equal(checked.state.pendingDecision.files[0], "src/session.mjs");
  assert.ok(checked.state.timeline.length >= 2);

  const sessions = await fetch(`${base}/api/sessions`).then((r) => r.json());
  const session = sessions.find((s) => s.id === "auth-refactor");
  assert.ok(session);
  assert.equal(session.projectName, path.basename(root));
  assert.equal(session.pending, true);
  assert.equal(session.status, "fork");
  assert.ok(session.timelineCount >= 2);

  // 4. /api/events SSE alias delivers initial state
  const controller = new AbortController();
  const sseRes = await fetch(`${base}/api/events`, { signal: controller.signal });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get("content-type"), /text\/event-stream/);
  const reader = sseRes.body.getReader();
  const { value } = await reader.read();
  const chunk = new TextDecoder().decode(value);
  assert.match(chunk, /^data: \{/);
  controller.abort();
});

test("macOS native companion uses menu bar NSStatusItem, spacious NSPopover, UNUserNotificationCenter, and macOS 13-26 glass fallback", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /NSStatusItem/);
  assert.match(source, /NSPopover/);
  assert.match(source, /kHoopDefaultWidth = 720\.0/);
  assert.match(source, /kHoopDefaultHeight = 540\.0/);
  assert.match(source, /kHoopMinWidth = 680\.0/);
  assert.match(source, /kHoopMinHeight = 520\.0/);
  assert.match(source, /UNUserNotificationCenter/);
  assert.match(source, /canUseUserNotifications/);
  assert.match(source, /NSClassFromString\(@"NSGlassEffectView"\)/);
  assert.match(source, /NSVisualEffectView/);
  assert.match(source, /kVK_ANSI_H/);
  assert.doesNotMatch(source, /\[self\.window orderFront:nil\];\s*\}\s*- \(void\)placeAtTopRight/);
});
