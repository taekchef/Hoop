import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("overlay uses deep obsidian translucent glass with zero beige surfaces and 12px+ typography", () => {
  const css = read("../public/overlay.css");
  const html = read("../public/overlay.html");
  const mark = read("../public/hoop-mark.svg");

  // No flat beige or terracotta tokens
  for (const forbidden of ["#e9e6e0", "#fbfaf7", "#f5f3ed", "#f1eee8", "#b24e35", "#b04a30"]) {
    assert.ok(!css.toLowerCase().includes(forbidden), `overlay.css must not contain ${forbidden}`);
    assert.ok(!html.toLowerCase().includes(forbidden), `overlay.html must not contain ${forbidden}`);
    assert.ok(!mark.toLowerCase().includes(forbidden), `hoop-mark.svg must not contain ${forbidden}`);
  }

  // Deep obsidian glass tokens, specular top highlight, backdrop blur, reduced motion
  assert.match(css, /--obsidian-glass:\s*rgba\(/);
  assert.match(css, /--obsidian-glass-card:\s*rgba\(/);
  assert.match(css, /backdrop-filter:\s*blur\(/);
  assert.match(css, /\.companion::before[\s\S]*height:\s*1px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

  // Luminous dual-arc palette (violet-indigo human, mint aligned, amber fork/drift)
  assert.match(css, /--indigo-arc:\s*#7C6BFF/i);
  assert.match(css, /--mint-arc:\s*#34D399/i);
  assert.match(css, /--amber-arc:\s*#F59E0B/i);
  assert.match(mark, /#7C6BFF/i);
  assert.match(mark, /#34D399/i);

  // Compact capsule height <= 42px
  const compactBlock = css.match(/\.companion\[data-compact="true"\]\s*\{[^}]+\}/)?.[0] || "";
  const heightMatch = compactBlock.match(/\bheight:\s*(\d+(?:\.\d+)?)px/);
  assert.ok(heightMatch, "compact capsule must declare an explicit height");
  assert.ok(Number(heightMatch[1]) <= 42, `compact capsule height ${heightMatch[1]}px must be <= 42px`);

  // Every font-size declaration must be >= 12px
  const fontSizes = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  assert.ok(fontSizes.length > 0, "expected font-size declarations in overlay.css");
  const sub12 = fontSizes.filter((size) => size < 12);
  assert.deepEqual(sub12, [], `found sub-12px font-size declarations: ${sub12.join(", ")}`);
});

test("overlay separates secondary panels into an on-demand popover drawer and supports keycap fork actions", () => {
  const html = read("../public/overlay.html");
  const js = read("../public/overlay.js");

  const mainSection = html.match(/<main[^>]*id="companion"[\s\S]*?<\/main>/)?.[0] || "";
  const drawerSection = html.match(/<aside[^>]*id="popoverDrawer"[\s\S]*?<\/aside>/)?.[0] || "";
  assert.ok(mainSection.length > 0, "expected main#companion");
  assert.ok(drawerSection.length > 0, "expected aside#popoverDrawer");

  // Secondary forms must live in the popover drawer, not stacked inside main.companion
  for (const panelId of ["settingsPanel", "projectPanel", "analyzerPanel", "sessionsPanel"]) {
    assert.ok(!mainSection.includes(`id="${panelId}"`), `${panelId} must not be stacked inside main#companion`);
    assert.ok(drawerSection.includes(`id="${panelId}"`), `${panelId} must live inside aside#popoverDrawer`);
  }

  // Direction fork card presents concise quotes and 1/2/3 keycap actions without nested disclosure
  const cardSection = mainSection.match(/<div id="directionCard"[\s\S]*?<\/div>\s*<section id="receipt"/)?.[0] || "";
  assert.match(cardSection, /你的要求/);
  assert.match(cardSection, /助手的回复/);
  assert.match(cardSection, /data-decision="stay"[\s\S]*>1<\/kbd>[\s\S]*保持原方向/);
  assert.match(cardSection, /data-decision="compare"[\s\S]*>2<\/kbd>[\s\S]*先比较方案/);
  assert.match(cardSection, /data-decision="ignore"[\s\S]*>3<\/kbd>[\s\S]*忽略/);
  assert.doesNotMatch(cardSection, /<details/);

  // Keyboard shortcuts 1, 2, 3, Escape and native messageHandlers preserved
  assert.match(js, /"1":\s*"stay"/);
  assert.match(js, /"2":\s*"compare"/);
  assert.match(js, /"3":\s*"ignore"/);
  assert.match(js, /event\.key === "Escape"/);
  assert.match(js, /window\.webkit\?\.messageHandlers\?\.resize\?\.postMessage/);
});

test("native companion supports animated frame resizing and respects reduced motion", () => {
  const source = read("../macos/HoopCompanion.m");
  assert.match(source, /NSAnimationContext runAnimationGroup:/);
  assert.match(source, /accessibilityDisplayShouldReduceMotion/);
  assert.match(source, /self\.window\.animator setFrame:frame display:YES/);
});
