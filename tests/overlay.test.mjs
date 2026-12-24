import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
const macos = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");

test("Stream D1 overlay markup provides dual-sine SVG waves, drift card, custom input bar, and preserved panels", () => {
  // 28x16 dual-sine harmonic wave SVGs
  assert.match(html, /id="harmonicWave"[^>]*viewBox="0 0 28 16"[^>]*width="28"[^>]*height="16"/);
  assert.match(html, /id="driftWave"[^>]*viewBox="0 0 28 16"[^>]*width="28"[^>]*height="16"/);
  assert.match(html, /id="inputWave"[^>]*viewBox="0 0 28 16"[^>]*width="28"[^>]*height="16"/);

  // Setup capsule button
  assert.match(html, /id="setupActionBtn"[^>]*>选项目</);

  // Drift intervention card & 3 squircle actions with keycaps
  assert.match(html, /id="driftCard"/);
  assert.match(html, /data-decision="stay"[\s\S]*拉回[\s\S]*<kbd>1<\/kbd>/);
  assert.match(html, /data-decision="compare"[\s\S]*对比[\s\S]*<kbd>2<\/kbd>/);
  assert.match(html, /id="driftSpeakBtn"[\s\S]*说一句[\s\S]*<kbd>3<\/kbd>/);
  assert.match(html, /id="driftDismiss"[^>]*data-decision="ignore"/);

  // Drift custom input bar
  assert.match(html, /id="driftInputBar"/);
  assert.match(html, /id="driftCustomInput"[^>]*placeholder="告诉 AI 你的想法…"/);
  assert.match(html, /id="driftInputSend"[\s\S]*发送[\s\S]*<kbd>↵<\/kbd>/);
  assert.match(html, /id="driftInputCancel"[^>]*>Esc</);

  // Preserved panels & controls
  for (const id of ["mainView", "settingsPanel", "projectPanel", "analyzerPanel", "sessionsPanel", "toast"]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing preserved panel #${id}`);
  }
});

test("Stream D1 CSS enforces obsidian smoked-glass tokens, exact state dimensions, and reduced-motion support", () => {
  assert.match(css, /rgba\(18,\s*20,\s*26,\s*0\.84\)/);
  assert.match(css, /backdrop-filter:\s*blur\(24px\)/);
  assert.match(css, /rgba\(255,\s*255,\s*255,\s*0\.08\)/);
  assert.match(css, /rgba\(255,\s*255,\s*255,\s*0\.14\)/);

  // Exact dimensions & corner radii per HUD state
  assert.match(css, /\[data-hud="idle"\]\s*\{\s*width:\s*184px;\s*border-radius:\s*19px;\s*\}/);
  assert.match(css, /\[data-hud="checking"\]\s*\{\s*width:\s*196px;\s*border-radius:\s*19px;\s*\}/);
  assert.match(css, /\[data-hud="setup"\]\s*\{\s*width:\s*264px;\s*border-radius:\s*20px;\s*\}/);
  assert.match(css, /\[data-hud="resolved"\]\s*\{\s*width:\s*204px;\s*border-radius:\s*19px;\s*\}/);
  assert.match(css, /\[data-hud="drift"\]\s*\{\s*width:\s*428px;\s*border-radius:\s*22px;\s*\}/);
  assert.match(css, /\[data-hud="drift-input"\]\s*\{\s*width:\s*428px;\s*border-radius:\s*18px;\s*\}/);

  // Reduced motion compliance
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test("Stream D1 JS wires wave presets, HUD geometry, shortcuts, demo mode, and native resize radius sync", () => {
  assert.match(js, /HUD_GEOMETRY/);
  assert.match(js, /idle:\s*\{\s*width:\s*184,\s*height:\s*38,\s*radius:\s*19\s*\}/);
  assert.match(js, /checking:\s*\{\s*width:\s*196,\s*height:\s*38,\s*radius:\s*19\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*264,\s*height:\s*40,\s*radius:\s*20\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*204,\s*height:\s*38,\s*radius:\s*19\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*428,\s*height:\s*152,\s*radius:\s*22\s*\}/);
  assert.match(js, /"drift-input":\s*\{\s*width:\s*428,\s*height:\s*52,\s*radius:\s*18\s*\}/);

  // Keyboard shortcuts and reduced-motion check
  assert.match(js, /prefers-reduced-motion:\s*reduce/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /event\.key === "Escape"/);

  // Resize bridge sends radius
  assert.match(js, /messageHandlers\?\.resize\?\.postMessage\(\{\s*width,\s*height,\s*radius\s*\}\)/);
});

test("macOS companion supports compact Stream D1 pills, 428px drift cards, and dynamic cornerRadius sync", () => {
  assert.match(macos, /@property\(strong\)\s*NSGlassEffectView\s*\*glassView;/);
  assert.match(macos, /self\.glassView\.cornerRadius\s*=/);
  assert.match(macos, /message\.body\[@"radius"\]/);
  assert.match(macos, /MIN\(460,/);
  assert.match(macos, /MAX\(50,/);
});
