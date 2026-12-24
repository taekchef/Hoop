import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("Stream B3 overlay defines all 5 single-row full-pill states and exact dimensions", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");

  // Five single-row pill views exist in HTML
  for (const id of ["idleView", "setupView", "driftView", "inputView", "resolvedView"]) {
    assert.match(html, new RegExp(`id="${id}"`), `overlay.html must include #${id}`);
  }

  // Exact copy & controls
  assert.match(html, /选项目/);
  assert.match(html, /看示例/);
  assert.match(html, /偏离/);
  assert.match(html, /拉回/);
  assert.match(html, /对比/);
  assert.match(html, /说一句/);
  assert.match(html, /补充指令，直接拉回方向…/);
  assert.match(html, /已拉回/);
  assert.match(html, /重播/);
  assert.match(html, /退出/);
  assert.match(html, /连接 Codex/);

  // Obsidian liquid glass & exact 5-state pill dimensions in CSS
  assert.match(css, /rgba\(11,\s*13,\s*18,\s*0\.88\)/);
  assert.match(css, /backdrop-filter:\s*blur\(24px\)\s*saturate\(180%\)/);
  assert.match(css, /border-radius:\s*9999px/);
  assert.match(css, /\[data-mode="idle"\][^{]*\{[^}]*width:\s*128px;[^}]*height:\s*36px;[^}]*border-radius:\s*18px/);
  assert.match(css, /\[data-mode="setup"\][^{]*\{[^}]*width:\s*244px;[^}]*height:\s*38px;[^}]*border-radius:\s*19px/);
  assert.match(css, /\[data-mode="drift"\][^{]*\{[^}]*width:\s*540px;[^}]*height:\s*46px;[^}]*border-radius:\s*23px/);
  assert.match(css, /\[data-mode="input"\][^{]*\{[^}]*width:\s*460px;[^}]*height:\s*44px;[^}]*border-radius:\s*22px/);
  assert.match(css, /\[data-mode="resolved"\][^{]*\{[^}]*width:\s*192px;[^}]*height:\s*36px;[^}]*border-radius:\s*18px/);

  // JS dimension table & native resize cornerRadius sync
  assert.match(js, /idle:\s*\{\s*width:\s*128,\s*height:\s*36,\s*cornerRadius:\s*18\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*244,\s*height:\s*38,\s*cornerRadius:\s*19\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*540,\s*height:\s*46,\s*cornerRadius:\s*23\s*\}/);
  assert.match(js, /input:\s*\{\s*width:\s*460,\s*height:\s*44,\s*cornerRadius:\s*22\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*192,\s*height:\s*36,\s*cornerRadius:\s*18\s*\}/);
  assert.match(js, /resize\?\.postMessage\(\{\s*width,\s*height,\s*cornerRadius\s*\}\)/);
});

test("native macOS companion syncs cornerRadius = height / 2 for Stream B3 pill resizing", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /@property\(strong\)\s+NSGlassEffectView\s+\*glassView;/);
  assert.match(source, /self\.glassView\.cornerRadius\s*=\s*cornerRadius;/);
  assert.match(source, /contentHeight\s*\/\s*2\.0/);
  assert.match(source, /MIN\(620\.0/);
  assert.match(source, /MAX\(36\.0/);
});
