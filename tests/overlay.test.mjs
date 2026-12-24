import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");

test("Stream F3 CSS enforces zero glassmorphism and strict monochrome + vermilion polarity tokens", () => {
  // Zero glassmorphism / blur / soft gradients / drop-shadow haze
  assert.doesNotMatch(css, /backdrop-filter/i);
  assert.doesNotMatch(css, /-webkit-backdrop-filter/i);
  assert.doesNotMatch(css, /box-shadow\s*:/i);
  assert.doesNotMatch(css, /linear-gradient|radial-gradient/i);

  // Exact Stream F3 architectural palette & radii
  assert.match(css, /--ink:\s*#111111/i);
  assert.match(css, /--bone:\s*#F5F3EE/i);
  assert.match(css, /--vermilion:\s*#E63B19/i);
  assert.match(css, /--frame-dark:\s*#303030/i);
  assert.match(css, /--radius-bar:\s*3px/i);
  assert.match(css, /--radius-card:\s*4px/i);
  assert.match(css, /--hairline:\s*0\.5px/i);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/i);
});

test("Stream F3 CSS and JS sync exact state dimensions with macOS companion", () => {
  // Verify exact state dimensions in CSS
  assert.match(css, /\[data-view="idle"\][^}]*width:\s*176px;\s*height:\s*36px/s);
  assert.match(css, /\[data-view="thinking"\][^}]*width:\s*184px;\s*height:\s*36px/s);
  assert.match(css, /\[data-view="setup"\][^}]*width:\s*256px;\s*height:\s*38px/s);
  assert.match(css, /\[data-view="resolved"\][^}]*width:\s*196px;\s*height:\s*36px/s);
  assert.match(css, /\[data-view="drift"\][^}]*width:\s*424px;\s*min-height:\s*148px/s);
  assert.match(css, /\[data-view="drift-input"\][^}]*width:\s*424px;\s*height:\s*48px/s);

  // Verify synced STREAM_F_DIMENSIONS table in JS
  assert.match(js, /idle:\s*\{\s*width:\s*176,\s*height:\s*36\s*\}/);
  assert.match(js, /thinking:\s*\{\s*width:\s*184,\s*height:\s*36\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*256,\s*height:\s*38\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*424,\s*height:\s*148\s*\}/);
  assert.match(js, /"drift-input":\s*\{\s*width:\s*424,\s*height:\s*48\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*196,\s*height:\s*36\s*\}/);
});

test("Stream F3 markup contains all required states, ruler ticks, and editorial action grid", () => {
  assert.match(html, /id="rulerTicks"/);
  assert.match(html, /id="idleBar"/);
  assert.match(html, /id="thinkingBar"/);
  assert.match(html, /id="setupBar"/);
  assert.match(html, /id="resolvedBar"/);
  assert.match(html, /id="driftCard"/);
  assert.match(html, /id="driftInputForm"/);
  assert.match(html, /id="compareDrawer"/);
  assert.match(html, /ALIGNED · 00/);
  assert.match(html, /SYNC/);
  assert.match(html, /未关联项目/);
  assert.match(html, /选项目/);
  assert.match(html, /02 \/ DRIFT DETECTED/);
  assert.match(html, /ESC ×/);
  assert.match(html, /01<\/span>\s*拉回/);
  assert.match(html, /02<\/span>\s*对比/);
  assert.match(html, /03<\/span>\s*说一句/);
  assert.match(html, /输入一句话指令\.\.\./);
  assert.match(html, /已拉回方向/);
});
