import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("overlay UI implements v3 Liquid Glass Optical Floating HUD without web-card clutter or wall of text", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
  const svg = fs.readFileSync(new URL("../public/hoop-mark.svg", import.meta.url), "utf8");

  // Hero optical dual-arc instrument stage (120x120 viewBox, bloom, eccentric tension, spark, convergence wave)
  assert.match(html, /class="hero-stage"/);
  assert.match(html, /viewBox="0 0 120 120"/);
  assert.match(html, /class="ring-bloom"/);
  assert.match(html, /class="ring-spark"/);
  assert.match(html, /class="ring-wave"/);
  assert.match(svg, /#f59e0b/);

  // Liquid Glass capsule proportions & material + reduced-motion support
  assert.match(css, /backdrop-filter:\s*blur\(36px\)\s*saturate\(180%\)/);
  assert.match(css, /--radius-hud:\s*26px/);
  assert.match(css, /width:\s*320px/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  // Zero wall-of-text / zero permanent textarea / zero web topbar header
  assert.doesNotMatch(html, /<textarea\b/i);
  assert.doesNotMatch(html, /<h1\b/i);
  assert.doesNotMatch(html, /class="topbar"/);

  // Two-line frameless comparison + progressive detail disclosure + Spotlight command bar + HUD capsule dock
  assert.match(html, /class="compare-lines"/);
  assert.match(html, /你要/);
  assert.match(html, /他在/);
  assert.match(html, /id="detailToggle"/);
  assert.match(html, /详情 ›/);
  assert.match(html, /id="spotlightBar"/);
  assert.match(html, /id="customSteering"/);
  assert.match(html, /id="retainRuleToggle"/);
  assert.match(html, /顺便记住这条规矩/);
  assert.match(html, /class="hud-dock drift-dock"/);
  assert.match(html, /拉回/);
  assert.match(html, /对比/);
  assert.match(html, /说一句/);

  // Keyboard shortcuts and API contract
  assert.match(js, /retain_rule:\s*target\.retainRule/);
  assert.match(js, /if \(target\.note\) body\.note = target\.note/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);

  // Forbidden legacy & AI-slop copy
  assert.doesNotMatch(html, /双弧方向伴侣|偏移对照|检查模型|工作项目|原方向 · YOU|你的原要求|填入默认指令|原任务已读取纠正内容/);
  assert.doesNotMatch(js, /双弧方向伴侣|偏移对照|原任务已读取纠正内容/);
  assert.doesNotMatch(html, /dailyLimit|每天最多|sendPanel|data-host="claude"|direction-icon|distanceValue|演示一次分叉/);
  assert.match(html, /连接 Codex/);
});

test("decision endpoint persists custom steering note and retained rule into memory", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-overlay-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  setIntent(root, "加一个摘录笔记本，和普通笔记本平级，直接复用现有列表和导航。", { sessionId: "demo-check" });
  const checked = await checkDirection(
    root,
    { direction: "新建 src/excerpt/ 独立子系统，单独做一套侧边栏和排序逻辑。", impact: "high", reversibility: "hard" },
    "demo-check"
  );
  assert.ok(checked.state.pendingDecision);

  const customNote = "直接复用现有笔记列表和导航，不要新建独立子系统。";
  const res = await post("/api/decision", {
    session_id: "demo-check",
    action: "stay",
    decision_id: checked.state.pendingDecision.id,
    note: customNote,
    retain_rule: true
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.result.guidance, customNote);
  assert.equal(payload.state.memory.rules.length, 1);
  assert.equal(payload.state.memory.rules[0].text, customNote);

  const latest = await fetch(base + "/api/state").then((r) => r.json());
  assert.equal(latest.memory.rules.length, 1);
  assert.equal(latest.memory.rules[0].text, customNote);
});
