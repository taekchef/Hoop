import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("Stream C3 overlay HTML defines avionics compass vernier tapes, cockpit switches, and all panels", () => {
  const html = read("../public/overlay.html");
  // Compact & Drift SVG vernier tapes
  assert.match(html, /id="compactVernier"/);
  assert.match(html, /id="driftVernier"/);
  assert.match(html, /id="driftCursor"/);
  assert.match(html, /class="lubber-tri"/);
  for (const label of ["-15", "-10", "-5", "0°", "+5", "+10", "+15"]) {
    assert.ok(html.includes(`>${label}<`), `missing vernier scale label ${label}`);
  }
  // Knurled side grips
  assert.match(html, /knurled-left/);
  assert.match(html, /knurled-right/);
  // Five core states & readout bay
  assert.match(html, /id="compactStrip"/);
  assert.match(html, /id="setupStrip"/);
  assert.match(html, /id="driftView"/);
  assert.match(html, /id="driftInputView"/);
  assert.match(html, /id="driftCommandInput"/);
  assert.match(html, /PLAN:/);
  assert.match(html, /ACTL:/);
  // Cockpit momentary switch bank
  assert.match(html, /\[1\]/);
  assert.match(html, /拉回/);
  assert.match(html, /\[2\]/);
  assert.match(html, /对比/);
  assert.match(html, /\[3\]/);
  assert.match(html, /说一句/);
  // Preserved operational panels
  for (const panelId of ["settingsPanel", "projectPanel", "analyzerPanel", "sessionsPanel", "compareDrawer"]) {
    assert.ok(html.includes(`id="${panelId}"`), `missing panel ${panelId}`);
  }
});

test("Stream C3 overlay CSS enforces gunmetal titanium material tokens, 5-state sizes, and forbids blur/neon glow", () => {
  const css = read("../public/overlay.css");
  // Core color tokens
  for (const token of ["#171A1E", "#0C0F12", "#0B0E11", "#111418", "#1C2026", "#FF5500", "#4CAF78"]) {
    assert.ok(css.includes(token), `missing avionics token ${token}`);
  }
  // Exact 5-state dimensions & corner radii
  assert.match(css, /\[data-view="idle"\][\s\S]*?width:\s*228px;[\s\S]*?height:\s*38px;[\s\S]*?border-radius:\s*7px;/);
  assert.match(css, /\[data-view="setup"\][\s\S]*?width:\s*276px;[\s\S]*?height:\s*40px;[\s\S]*?border-radius:\s*7px;/);
  assert.match(css, /\[data-view="resolved"\][\s\S]*?width:\s*228px;[\s\S]*?height:\s*38px;[\s\S]*?border-radius:\s*7px;/);
  assert.match(css, /\[data-view="drift"\][\s\S]*?width:\s*440px;[\s\S]*?min-height:\s*168px;[\s\S]*?border-radius:\s*10px;/);
  assert.match(css, /\[data-view="drift-input"\][\s\S]*?width:\s*440px;[\s\S]*?height:\s*52px;[\s\S]*?border-radius:\s*8px;/);
  // Anti-wrap & tabular numerals
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /white-space:\s*nowrap/);
  // Knurled repeating-linear-gradient & tactile 1px switch depression
  assert.match(css, /repeating-linear-gradient/);
  assert.match(css, /translateY\(1px\)/);
  // Forbidden patterns: no glassmorphism blur, no colored outer border/glow
  assert.doesNotMatch(css, /backdrop-filter\s*:/i);
  assert.doesNotMatch(css, /drop-shadow\(/i);
});

test("Stream C3 overlay JS and macOS companion synchronize 5-state dimensions, radii, demo mode, and keyboard shortcuts", () => {
  const js = read("../public/overlay.js");
  assert.match(js, /idle:\s*\{\s*width:\s*228,\s*height:\s*38,\s*cornerRadius:\s*7\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*276,\s*height:\s*40,\s*cornerRadius:\s*7\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*440,\s*height:\s*168,\s*cornerRadius:\s*10\s*\}/);
  assert.match(js, /"drift-input":\s*\{\s*width:\s*440,\s*height:\s*52,\s*cornerRadius:\s*8\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*228,\s*height:\s*38,\s*cornerRadius:\s*7\s*\}/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /event\.key === "Enter"/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /params\.get\("demo"\)/);
  assert.match(js, /cornerRadius/);

  const macos = read("../macos/HoopCompanion.m");
  assert.match(macos, /NSMakeSize\(244, 54\)/);
  assert.match(macos, /MAX\(244, MIN\(456/);
  assert.match(macos, /message\.body\[@"cornerRadius"\]/);
  assert.match(macos, /self\.glassView\.cornerRadius/);
});

test("hoop-mark.svg uses Stream C3 avionics compass vernier palette", () => {
  const svg = read("../public/hoop-mark.svg");
  assert.match(svg, /#171A1E/);
  assert.match(svg, /#0C0F12/);
  assert.match(svg, /#FF5500/);
});
