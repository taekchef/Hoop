import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("overlay UI implements v4 ChatGPT Mini floating orb + ultra-thin full-pill capsules + native morph protocol", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
  const objc = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");

  // 1. Pure 88x88 circular orb (zero rectangular wrapper)
  assert.match(html, /class="orb-body"/);
  assert.match(html, /id="directionRing"/);
  assert.match(html, /viewBox="0 0 120 120"/);
  assert.match(css, /\.companion\s*\{[\s\S]*?background:\s*transparent/);
  assert.match(css, /\.orb-body\s*\{[\s\S]*?width:\s*88px;[\s\S]*?height:\s*88px;[\s\S]*?border-radius:\s*50%/);
  assert.match(css, /backdrop-filter:\s*blur\(28px\)/);

  // 2. Setup detached micro-pills (选项目 / 看示例)
  assert.match(html, /id="setupView"/);
  assert.match(html, /选项目/);
  assert.match(html, /看示例/);

  // 3. ChatGPT Mini ultra-thin drift capsule (500x64, 9999px radius, 3 zones, amber bloom)
  assert.match(html, /class="drift-capsule"/);
  assert.match(html, /class="drift-ring-zone"/);
  assert.match(html, /你要 ·/);
  assert.match(html, /他在 ·/);
  assert.match(html, /拉回/);
  assert.match(html, /对比/);
  assert.match(css, /\.drift-capsule\s*\{[\s\S]*?width:\s*500px;[\s\S]*?height:\s*64px;[\s\S]*?border-radius:\s*var\(--radius-pill\)/);
  assert.match(css, /--radius-pill:\s*9999px/);
  assert.match(css, /#e59352/);

  // 4. In-place ChatGPT Mini single-line input capsule (440x56, 9999px radius, compact living Hoop ring)
  assert.match(html, /id="spotlightBar"/);
  assert.match(html, /id="spotlightBack"/);
  assert.match(html, /class="mini-ring"/);
  assert.match(html, /placeholder="补充一句给助手的话…"/);
  assert.match(html, /id="retainRuleToggle"/);
  assert.match(html, /id="spotlightSend"/);
  assert.match(css, /\.spotlight-pill\s*\{[\s\S]*?width:\s*440px;[\s\S]*?height:\s*56px;[\s\S]*?border-radius:\s*var\(--radius-pill\)/);

  // 5. Resolved emerald orb + detached 已拉回 pill + reduced motion
  assert.match(html, /已拉回/);
  assert.match(css, /#34d399/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  // 6. JS morph resize protocol (height/2 exact cornerRadius) & keyboard shortcuts (1/2/3/Esc)
  assert.match(js, /width:\s*88,\s*height:\s*88,\s*cornerRadius:\s*44,\s*transparentShell:\s*false/);
  assert.match(js, /width:\s*500,\s*height:\s*64,\s*cornerRadius:\s*32,\s*transparentShell:\s*false/);
  assert.match(js, /width:\s*440,\s*height:\s*56,\s*cornerRadius:\s*28,\s*transparentShell:\s*false/);
  assert.match(js, /\$\("driftCapsule"\)\.hidden = spotlightOpen/);
  assert.match(js, /retain_rule:\s*target\.retainRule/);
  assert.match(js, /if \(target\.note\) body\.note = target\.note/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);

  // 7. Native macOS HoopCompanion.m dynamic glassView + 104x104 (r=44) + relaxed minSize + transparentShell
  assert.match(objc, /@property\(strong\)\s*NSGlassEffectView\s*\*glassView;/);
  assert.match(objc, /NSMakeSize\(104,\s*104\)/);
  assert.match(objc, /self\.glassView\.cornerRadius\s*=\s*44;/);
  assert.match(objc, /self\.window\.minSize\s*=\s*NSMakeSize\(72,\s*72\)/);
  assert.match(objc, /MAX\(72,\s*MIN\(560,/);
  assert.match(objc, /transparentShell/);
  assert.match(objc, /self\.glassView\.hidden\s*=\s*YES/);
  assert.match(objc, /self\.glassView\.cornerRadius\s*=/);

  // 8. Zero wall-of-text / zero forbidden legacy strings + server baseline
  assert.doesNotMatch(html, /<textarea\b/i);
  assert.doesNotMatch(html, /<h1\b/i);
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
