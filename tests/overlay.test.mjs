import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
const svg = fs.readFileSync(new URL("../public/hoop-mark.svg", import.meta.url), "utf8");
const macos = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");

test("Stream B1 Dynamic Island defines exact 5-state dimensions and capsule radii", () => {
  assert.match(css, /\.island\[data-island-state="idle"\]\s*\{[^}]*width:\s*164px;[^}]*height:\s*28px;[^}]*border-radius:\s*14px;/s);
  assert.match(css, /\.island\[data-island-state="setup"\]\s*\{[^}]*width:\s*236px;[^}]*height:\s*32px;[^}]*border-radius:\s*16px;/s);
  assert.match(css, /\.island\[data-island-state="drift"\]\s*\{[^}]*width:\s*468px;[^}]*height:\s*76px;[^}]*border-radius:\s*24px;/s);
  assert.match(css, /\.island\[data-island-state="input"\]\s*\{[^}]*width:\s*440px;[^}]*height:\s*40px;[^}]*border-radius:\s*20px;/s);
  assert.match(css, /\.island\[data-island-state="resolved"\]\s*\{[^}]*width:\s*176px;[^}]*height:\s*28px;[^}]*border-radius:\s*14px;/s);
});

test("Stream B1 uses hardware matte obsidian material and avoids forbidden visual patterns", () => {
  assert.match(css, /#040406/);
  assert.match(css, /rgba\(4,\s*4,\s*6,\s*0\.96\)/);
  assert.match(css, /inset 0 0 0 0\.5px/);
  assert.match(css, /radial-gradient/);
  assert.match(css, /"SF Pro Text"/);
  assert.match(css, /"PingFang SC"/);
  assert.doesNotMatch(html, /spinner/i);
  assert.doesNotMatch(css, /spinner|neon/i);
  assert.match(svg, /#040406/);
  assert.match(svg, /#F5F5F7/);
});

test("Stream B1 markup includes all 5 faces, compare drawer, and required controls", () => {
  for (const id of [
    "faceIdle",
    "faceSetup",
    "faceDrift",
    "faceInput",
    "faceResolved",
    "comparePanel",
    "settingsPanel",
    "projectPanel",
    "analyzerPanel",
    "sessionsPanel",
    "idleProject",
    "idleEq",
    "setupChooseProject",
    "setupDemoButton",
    "setupSettingsButton",
    "btnPullBack",
    "btnCompare",
    "btnSpeak",
    "btnDismiss",
    "steerInput",
    "retainRuleBtn",
    "sendSteerBtn",
    "resolvedPrimaryAction",
    "resolvedSecondaryAction"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(html, /补充指令，回车即发…/);
  assert.match(html, /选项目/);
  assert.match(html, /看示例/);
  assert.match(html, /拉回/);
  assert.match(html, /对比/);
  assert.match(html, /说一句/);
  assert.match(html, /已拉回/);
});

test("overlay.js preserves SSE, API endpoints, demo mode, shortcuts, and dynamic resize specs", () => {
  assert.match(js, /new EventSource\("\/events"\)/);
  assert.match(js, /\/api\/state/);
  assert.match(js, /\/api\/system/);
  assert.match(js, /\/api\/decision/);
  assert.match(js, /retain_rule/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /idle:\s*\{\s*width:\s*164,\s*height:\s*28,\s*cornerRadius:\s*14\s*\}/);
  assert.match(js, /setup:\s*\{\s*width:\s*236,\s*height:\s*32,\s*cornerRadius:\s*16\s*\}/);
  assert.match(js, /drift:\s*\{\s*width:\s*468,\s*height:\s*76,\s*cornerRadius:\s*24\s*\}/);
  assert.match(js, /input:\s*\{\s*width:\s*440,\s*height:\s*40,\s*cornerRadius:\s*20\s*\}/);
  assert.match(js, /resolved:\s*\{\s*width:\s*176,\s*height:\s*28,\s*cornerRadius:\s*14\s*\}/);
  assert.match(js, /messageHandlers\?\.resize\?\.postMessage/);
});

test("HoopCompanion.m supports dynamic capsule height/2 cornerRadius and 24px expanded transition", () => {
  assert.match(macos, /@property\(strong\)\s+NSGlassEffectView\s+\*glassView;/);
  assert.match(macos, /contentHeight <= 44\.0 \? contentHeight \/ 2\.0 : 24\.0/);
  assert.match(macos, /self\.glassView\.animator\.cornerRadius = targetRadius/);
  assert.match(macos, /MAX\(164\.0,\s*MIN\(480\.0/);
  assert.match(macos, /MAX\(28\.0,\s*MIN\(660\.0/);
});
