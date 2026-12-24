import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("overlay UI implements v6 native macOS neutral smoked glass visual system + crisp geometric SVGs + morph protocol", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
  const objc = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");

  // 1. Unified neutral dark smoked glass shell & strict ban on colored borders, neon glows, and blurry LED dots
  assert.match(css, /--glass-bg:\s*rgba\(24,\s*25,\s*29,\s*0\.88\)/);
  assert.match(css, /backdrop-filter:\s*blur\(24px\)\s*saturate\(160%\)/);
  assert.match(css, /--glass-border:\s*rgba\(255,\s*255,\s*255,\s*0\.11\)/);
  assert.match(css, /--glass-rim:\s*inset 0 1px 0 rgba\(255,\s*255,\s*255,\s*0\.13\)/);
  assert.match(css, /--glass-shadow:\s*0 18px 44px rgba\(0,\s*0,\s*0,\s*0\.56\),\s*0 2px 10px rgba\(0,\s*0,\s*0,\s*0\.32\)/);
  assert.match(css, /background-color:\s*#0d0e12/);
  assert.doesNotMatch(css, /radial-gradient/);
  assert.doesNotMatch(css, /rgba\(245,\s*166,\s*92|rgba\(52,\s*211,\s*153,\s*0\.52\)|pill-shimmer|pill-bloom|drift-bloom|spotlight-bloom/);
  assert.doesNotMatch(html, /status-dot|pill-shimmer|pill-bloom|drift-bloom|spotlight-bloom|orb-body|viewBox="0 0 120 120"/);

  // 2. Resting / listening compact capsule (168-196x38, r=19) with crisp 16px geometric Hoop SVG & status phrase
  assert.match(html, /class="mini-pill"/);
  assert.match(html, /id="hoopMark"/);
  assert.match(html, /id="projectPillName"/);
  assert.match(html, /id="calmStatusText"/);
  assert.match(css, /\.mini-pill\[data-view="calm"\]\s*\{[\s\S]*?height:\s*38px;[\s\S]*?border-radius:\s*19px/);
  assert.match(css, /\.hoop-mark\[data-state="listening"\]\s+svg\s*\{[\s\S]*?animation:\s*hoop-spin/);

  // 3. Cold-start setup mini capsule (248-264x42, r=21) with frosted 选项目 + ghost 看示例 + settings icon
  assert.match(html, /id="setupView"/);
  assert.match(html, /选项目/);
  assert.match(html, /看示例/);
  assert.match(css, /\.mini-pill\[data-view="setup"\]\s*\{[\s\S]*?height:\s*42px;[\s\S]*?border-radius:\s*21px/);
  assert.match(css, /\.setup-primary-btn\s*\{[\s\S]*?background:\s*rgba\(255,\s*255,\s*255,\s*0\.12\)/);

  // 4. Drift spacious floating rounded rectangle (420x132, r=20) with internal warm amber hierarchy & 9px rounded-rect buttons
  assert.match(html, /class="drift-capsule"/);
  assert.match(html, /方向偏离/);
  assert.match(html, /你要/);
  assert.match(html, /他在/);
  assert.match(html, /拉回/);
  assert.match(html, /对比/);
  assert.match(html, /说一句/);
  assert.match(css, /\.drift-capsule\s*\{[\s\S]*?width:\s*420px;[\s\S]*?padding:\s*16px 18px;[\s\S]*?border-radius:\s*20px/);
  assert.match(css, /linear-gradient\(180deg,\s*rgba\(242,\s*163,\s*89,\s*0\.35\),\s*#f2a359\)/);
  assert.match(css, /\.action-btn\s*\{[\s\S]*?height:\s*30px;[\s\S]*?border-radius:\s*9px/);
  assert.match(css, /--ivory-bg:\s*#f2f2f4/);
  assert.match(css, /--ivory-text:\s*#121316/);

  // 5. In-place single-line input bar (420x52, r=16) with Hoop back button, borderless input, pin toggle, 28px ivory send button
  assert.match(html, /id="spotlightBar"/);
  assert.match(html, /id="spotlightBack"/);
  assert.match(html, /placeholder="补充一句给助手的话…"/);
  assert.match(html, /id="retainRuleToggle"/);
  assert.match(html, /id="spotlightSend"/);
  assert.match(css, /\.spotlight-pill\s*\{[\s\S]*?width:\s*420px;[\s\S]*?height:\s*52px;[\s\S]*?border-radius:\s*16px/);
  assert.match(css, /\.spotlight-send\s*\{[\s\S]*?width:\s*28px;[\s\S]*?height:\s*28px;[\s\S]*?border-radius:\s*50%/);

  // 6. Resolved neutral confirmation capsule (196-224x38, r=19) with 20px soft emerald badge + crisp checkmark + reduced motion
  assert.match(html, /id="resolvedBadge"/);
  assert.match(html, /已拉回/);
  assert.match(css, /\.mini-pill\[data-view="resolved"\]\s*\{[\s\S]*?height:\s*38px;[\s\S]*?border-radius:\s*19px/);
  assert.match(css, /--emerald:\s*#34d399/);
  assert.match(css, /--emerald-tint:\s*rgba\(52,\s*211,\s*153,\s*0\.14\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  // 7. JS morph resize protocol (19 / 21 / 20 / 16 / 19) & keyboard shortcuts (1/2/3/Esc)
  assert.match(js, /height:\s*38,\s*cornerRadius:\s*19,\s*transparentShell:\s*false/);
  assert.match(js, /height:\s*42,\s*cornerRadius:\s*21,\s*transparentShell:\s*false/);
  assert.match(js, /width:\s*420,\s*height,\s*cornerRadius:\s*20,\s*transparentShell:\s*false/);
  assert.match(js, /width:\s*420,\s*height:\s*52,\s*cornerRadius:\s*16,\s*transparentShell:\s*false/);
  assert.match(js, /\$\("driftCapsule"\)\.hidden = spotlightOpen/);
  assert.match(js, /retain_rule:\s*target\.retainRule/);
  assert.match(js, /if \(target\.note\) body\.note = target\.note/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);

  // 8. Native macOS HoopCompanion.m dynamic glassView + 196x54 (180x38 + 16px, r=19) + resize bounds
  assert.match(objc, /@property\(strong\)\s*NSGlassEffectView\s*\*glassView;/);
  assert.match(objc, /NSMakeSize\(196,\s*54\)/);
  assert.match(objc, /self\.glassView\.cornerRadius\s*=\s*19;/);
  assert.match(objc, /self\.window\.minSize\s*=\s*NSMakeSize\(80,\s*36\)/);
  assert.match(objc, /MAX\(80,\s*MIN\(560,/);
  assert.match(objc, /MAX\(36,\s*MIN\(676,/);
  assert.match(objc, /transparentShell/);

  // 9. Zero wall-of-text / zero forbidden legacy strings + server baseline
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
