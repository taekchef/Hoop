import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_DRAWER_PREFS,
  addSteeringRecord,
  buildQuickSteeringChips,
  computeNativeDrawerLayout,
  createPreviewFixtures,
  extractFilePaths,
  extractTimelineEntries,
  loadDrawerPrefs,
  normalizeDrawerPrefs,
  parseDrawerPreviewParams,
  saveDrawerPrefs,
  shouldAutoCollapse
} from "../public/drawer.js";
import { createHoopServer } from "../src/server.mjs";

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };
}

test("drawer preferences normalize defaults, validate bounds, and persist cleanly", () => {
  assert.deepEqual(normalizeDrawerPrefs(null), DEFAULT_DRAWER_PREFS);
  assert.deepEqual(
    normalizeDrawerPrefs({ edge: "left", heightMode: "half", pinned: true, autoExpandOnDrift: false, autoHideDelayMs: 9999 }),
    { edge: "left", heightMode: "half", pinned: true, autoExpandOnDrift: false, autoHideDelayMs: 2000 }
  );
  assert.deepEqual(
    normalizeDrawerPrefs({ edge: "top", heightMode: "tiny", autoHideDelayMs: 10 }),
    { edge: "right", heightMode: "full", pinned: false, autoExpandOnDrift: true, autoHideDelayMs: 120 }
  );

  const storage = makeMemoryStorage();
  saveDrawerPrefs(storage, { edge: "left", heightMode: "half", pinned: true, autoExpandOnDrift: false });
  assert.deepEqual(loadDrawerPrefs(storage), {
    edge: "left",
    heightMode: "half",
    pinned: true,
    autoExpandOnDrift: false,
    autoHideDelayMs: 420
  });
});

test("auto-hide guard protects pinned state, active typing, draft text, sub-panels, and busy requests", () => {
  assert.equal(shouldAutoCollapse({ expanded: true }), true);
  assert.equal(shouldAutoCollapse({ expanded: false }), false);
  assert.equal(shouldAutoCollapse({ expanded: true, pinned: true }), false);
  assert.equal(shouldAutoCollapse({ expanded: true, composerFocused: true }), false);
  assert.equal(shouldAutoCollapse({ expanded: true, hasDraftText: true }), false);
  assert.equal(shouldAutoCollapse({ expanded: true, activePanel: "settingsPanel" }), false);
  assert.equal(shouldAutoCollapse({ expanded: true, busy: true }), false);
});

test("native drawer layout computes exact collapsed rail and expanded workbench payloads", () => {
  const collapsed = computeNativeDrawerLayout({ expanded: false, edge: "right", heightMode: "full", pinned: false, attention: true, ring: "drift" });
  assert.equal(collapsed.width, 10);
  assert.equal(collapsed.interactive, false);
  assert.equal(collapsed.edge, "right");
  assert.equal(collapsed.attention, true);

  const expandedHalfLeft = computeNativeDrawerLayout({ expanded: true, edge: "left", heightMode: "half", pinned: true, attention: false, ring: "aligned" });
  assert.equal(expandedHalfLeft.width, 380);
  assert.equal(expandedHalfLeft.heightRatio, 0.62);
  assert.equal(expandedHalfLeft.edge, "left");
  assert.equal(expandedHalfLeft.pinned, true);
  assert.equal(expandedHalfLeft.interactive, true);
});

test("preview query parser and fixtures produce deterministic drift, aligned, and collapsed states", () => {
  assert.equal(parseDrawerPreviewParams(""), null);
  const parsed = parseDrawerPreviewParams("?preview=aligned&edge=left&height=half&pinned=1&panel=sessions&sent=1");
  assert.deepEqual(parsed, {
    mode: "aligned",
    edge: "left",
    heightMode: "half",
    pinned: true,
    panel: "sessions",
    sent: true
  });

  const drift = createPreviewFixtures("drift");
  assert.equal(drift.state.status, "drift");
  assert.ok(drift.state.pendingDecision);
  assert.equal(drift.defaultExpanded, true);
  assert.equal(drift.state.timeline.length, 4);

  const collapsed = createPreviewFixtures("collapsed-drift");
  assert.equal(collapsed.state.status, "drift");
  assert.equal(collapsed.defaultExpanded, false);

  const aligned = createPreviewFixtures("aligned");
  assert.equal(aligned.state.status, "aligned");
  assert.equal(aligned.state.pendingDecision, null);
});

test("timeline extraction, file path highlighting, quick chips, and steering history work together", () => {
  assert.deepEqual(
    extractFilePaths("正在修改 src/routes/auth.mjs 并新增 migrations/004_session.sql"),
    ["src/routes/auth.mjs", "migrations/004_session.sql"]
  );

  const driftFixture = createPreviewFixtures("drift");
  const timeline = extractTimelineEntries(driftFixture.state, 8);
  assert.equal(timeline.length, 4);
  assert.equal(timeline[2].drift, true);
  assert.equal(timeline[2].file, "src/routes/auth.mjs");

  const evidenceFallback = extractTimelineEntries({
    status: "aligned",
    updatedAt: "2026-12-27T06:00:00Z",
    timeline: [],
    observation: {
      evidence: [
        { id: "e1", role: "assistant", text: "更新了 src/middleware/auth-middleware.ts 重试参数", at: "2026-12-27T06:01:00Z" }
      ]
    }
  });
  assert.equal(evidenceFallback.length, 1);
  assert.equal(evidenceFallback[0].file, "src/middleware/auth-middleware.ts");

  const chips = buildQuickSteeringChips(driftFixture.state);
  assert.equal(chips[0].label, "撤回路由改动");

  let history = {};
  history = addSteeringRecord(history, "s1", { text: "禁止修改路由", action: "stay" }, 2);
  history = addSteeringRecord(history, "s1", { text: "回到原边界", action: "stay" }, 2);
  history = addSteeringRecord(history, "s1", { text: "仅修改认证中间件", action: "steer" }, 2);
  assert.equal(history.s1.length, 2);
  assert.equal(history.s1[0].text, "仅修改认证中间件");
  assert.equal(history.s1[1].text, "回到原边界");
});

test("edge-docked drawer HTML and macOS native companion satisfy structural contracts", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  assert.match(html, /id="edgeRail"/);
  assert.match(html, /id="drawer"/);
  assert.match(html, /id="anchorCard"/);
  assert.match(html, /id="comparisonSection"/);
  assert.match(html, /id="timelineSection"/);
  assert.match(html, /id="steeringInput"/);
  assert.match(html, /id="steeringHistoryList"/);

  const nativeSource = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(nativeSource, /edgeDockedFrameForExpanded:/);
  assert.match(nativeSource, /addScriptMessageHandler:self name:@"setDrawerLayout"/);
  assert.match(nativeSource, /addScriptMessageHandler:self name:@"drawerState"/);
  assert.match(nativeSource, /allowsKeyWindow/);
  assert.match(nativeSource, /NSTrackingArea/);
  assert.match(nativeSource, /visibleFrame/);
});

test("server serves drawer.js and accepts steering intent updates", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-drawer-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/drawer.js`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const setRes = await fetch(`${base}/api/intent`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "只重构认证中间件超时重试，不要改动路由。", newTask: true, session_id: "drawer-s1" })
  });
  assert.equal(setRes.status, 200);
  const refined = await fetch(`${base}/api/intent`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "不要新增数据库迁移脚本。", newTask: false, session_id: "drawer-s1" })
  }).then((r) => r.json());
  assert.match(refined.mission.raw, /认证中间件/);
  assert.ok(refined.timeline.length >= 2);
});
