import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (relativePath) => fs.readFileSync(new URL(relativePath, import.meta.url), "utf8");

test("Stream C1 overlay enforces OP-1 anodized aluminum, OLED cavity, and physical keycap structure", () => {
  const html = read("../public/overlay.html");
  const css = read("../public/overlay.css");
  const js = read("../public/overlay.js");
  const mark = read("../public/hoop-mark.svg");

  // Five core hardware surfaces + compare drawer + secondary panels
  for (const id of [
    "idleBar",
    "setupBar",
    "driftModule",
    "driftInputBar",
    "resolvedBar",
    "compareDrawer",
    "settingsPanel",
    "projectPanel",
    "analyzerPanel",
    "sessionsPanel"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `overlay.html must include #${id}`);
  }

  // Tactile keycaps and hardware details
  assert.match(html, /\[1\] 拉回/);
  assert.match(html, /\[2\] 对比/);
  assert.match(html, /\[3\] 说一句/);
  assert.match(html, /\[↵\]/);
  assert.match(html, /\[ESC\]/);
  assert.match(html, /未绑定项目 · STANDBY/);
  assert.match(html, /已回到轨道 · 0°/);
  assert.match(html, /class="speaker-matrix"/);
  assert.match(html, /class="micro-screw/);
  assert.match(html, /id="driftScaleSvg"/);
  assert.match(html, /id="driftPointer"/);

  // Material palette & exact state dimensions
  assert.match(css, /--alu-base:\s*#E6E7E9/i);
  assert.match(css, /--oled-bg:\s*#090A0C/i);
  assert.match(css, /--signal-orange:\s*#FF5500/i);
  assert.match(css, /--signal-green:\s*#3D8B5E/i);
  assert.match(css, /--key-grey-bg:\s*#D4D6DA/i);
  assert.match(css, /--key-charcoal-bg:\s*#2B2D30/i);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\[data-mode="idle"\][^}]*width:\s*200px[^}]*height:\s*38px[^}]*border-radius:\s*9px/s);
  assert.match(css, /\[data-mode="setup"\][^}]*width:\s*276px[^}]*height:\s*42px[^}]*border-radius:\s*10px/s);
  assert.match(css, /\[data-mode="drift"\][^}]*width:\s*436px[^}]*height:\s*168px[^}]*border-radius:\s*12px/s);
  assert.match(css, /\[data-mode="drift-input"\][^}]*width:\s*436px[^}]*height:\s*54px[^}]*border-radius:\s*10px/s);
  assert.match(css, /\[data-mode="resolved"\][^}]*width:\s*216px[^}]*height:\s*38px[^}]*border-radius:\s*9px/s);

  // Strictly forbidden styles: frosted dark glass blur & neon glow
  assert.doesNotMatch(css, /backdrop-filter/i);
  assert.doesNotMatch(css, /drop-shadow/i);
  assert.doesNotMatch(css, /filter:\s*blur/i);

  // JS state specs, shortcuts, demo mode, and native radius sync
  assert.match(js, /idle:\s*\{\s*width:\s*200,\s*height:\s*38,\s*radius:\s*9\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*276,\s*height:\s*42,\s*radius:\s*10\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*436,\s*height:\s*168,\s*radius:\s*12\s*\}/);
  assert.match(js, /"drift-input":\s*\{\s*width:\s*436,\s*height:\s*54,\s*radius:\s*10\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*216,\s*height:\s*38,\s*radius:\s*9\s*\}/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /resize\?\.postMessage\(\{\s*width,\s*height,\s*radius\s*\}\)/);

  // SVG mark uses OP-1 anodized aluminum + OLED + signal orange
  assert.match(mark, /#E6E7E9/i);
  assert.match(mark, /#090A0C/i);
  assert.match(mark, /#FF5500/i);
});

test("macOS companion syncs window bounds and cornerRadius with Stream C1 states", () => {
  const source = read("../macos/HoopCompanion.m");
  assert.match(source, /@property\(strong\)\s+NSGlassEffectView\s+\*glassView;/);
  assert.match(source, /self\.window\.minSize = NSMakeSize\(200, 54\);/);
  assert.match(source, /MAX\(200, MIN\(460,/);
  assert.match(source, /MAX\(54, MIN\(676,/);
  assert.match(source, /message\.body\[@"radius"\]/);
  assert.match(source, /self\.glassView\.cornerRadius =/);
});
