import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("Stream H HUD renders dual-phase vector oscilloscope and all 5 core states", () => {
  const html = read("../public/overlay.html");
  const css = read("../public/overlay.css");
  const js = read("../public/overlay.js");
  const svg = read("../public/hoop-mark.svg");

  // Dual-phase oscilloscope in compact bar (44x16) and drift header (52x18)
  assert.match(html, /id="directionRing"[^>]*viewBox="0 0 44 16"/);
  assert.match(html, /id="driftOsc"[^>]*viewBox="0 0 52 18"/);
  assert.match(html, /class="osc-baseline"/);
  assert.match(html, /class="osc-ref"/);
  assert.match(html, /class="osc-main"/);
  assert.match(html, /class="osc-split-drift"/);

  // Obsidian Instrument surface tokens & typography
  assert.match(css, /rgba\(20,\s*22,\s*26,\s*0\.92\)/);
  assert.match(css, /backdrop-filter:\s*blur\(16px\)\s*saturate\(140%\)/);
  assert.match(css, /rgba\(255,\s*255,\s*255,\s*0\.11\)/);
  assert.match(css, /inset 0 1px 0 rgba\(255,\s*255,\s*255,\s*0\.06\)/);
  assert.match(css, /JetBrains Mono/);
  assert.match(css, /tabular-nums/);
  assert.match(css, /#f5a524/i);
  assert.match(css, /#34d399/i);

  // 5 HUD states + keycaps + command prompt bar
  assert.match(html, /id="quickChooseProject"/);
  assert.match(html, /⌘O/);
  assert.match(html, /PHASE DRIFT/);
  assert.match(html, /id="driftInputBar"/);
  assert.match(html, /placeholder="告诉它回到原方向\.\.\."/);
  assert.match(html, /data-decision="stay"/);
  assert.match(html, /data-decision="compare"/);
  assert.match(html, /data-decision="ignore"/);
  assert.match(html, /id="saySomethingBtn"/);

  // Keyboard shortcuts & demo hooks
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /radius/);

  // Brand mark updated to Obsidian oscilloscope
  assert.match(svg, /#14161A/i);
  assert.match(svg, /#CBD5E1/i);
});

test("macOS companion supports dynamic 10-12px corner radius and dark appearance", () => {
  const source = read("../macos/HoopCompanion.m");
  assert.match(source, /NSAppearanceNameDarkAqua/);
  assert.match(source, /self\.glassView\.cornerRadius = radius/);
  assert.match(source, /MAX\(10,\s*MIN\(12,\s*radiusValue\.doubleValue\)\)/);
  assert.match(source, /MIN\(460,/);
});
