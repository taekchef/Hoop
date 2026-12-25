import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("native companion keeps system glass and does not steal focus on startup", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /NSGlassEffectView/);
  assert.match(source, /glassView\.contentView = self\.webView/);
  assert.match(source, /NSWindowStyleMaskNonactivatingPanel/);
  assert.match(source, /canBecomeKeyWindow/);
  assert.doesNotMatch(source, /activateIgnoringOtherApps|makeKeyAndOrderFront/);
  assert.match(source, /addScriptMessageHandler:self name:@"resize"/);
});

test("native companion animates frame and cornerRadius with macOS 13 fallback and reduced-motion bypass", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  const plist = fs.readFileSync(new URL("../macos/Info.plist", import.meta.url), "utf8");
  const buildScript = fs.readFileSync(new URL("../script/build_and_run.sh", import.meta.url), "utf8");

  assert.match(source, /@available\(macOS 26\.0, \*\)/);
  assert.match(source, /NSVisualEffectView/);
  assert.match(source, /NSVisualEffectMaterialHUDWindow/);
  assert.match(source, /NSAnimationContext runAnimationGroup:/);
  assert.match(source, /self\.window\.animator setFrame:frame display:YES/);
  assert.match(source, /accessibilityDisplayShouldReduceMotion/);
  assert.match(source, /message\.body\[@"cornerRadius"\]/);
  assert.match(source, /message\.body\[@"reducedMotion"\]/);

  assert.match(plist, /<key>LSMinimumSystemVersion<\/key>\s*<string>13\.0<\/string>/);
  assert.match(buildScript, /-mmacosx-version-min=13\.0/);
  assert.match(buildScript, /-framework QuartzCore/);
});

test("overlay bridge sends cornerRadius and reducedMotion and keeps native glass translucent", () => {
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");

  assert.match(js, /matchMedia\?\.\("\(\s*prefers-reduced-motion:\s*reduce\s*\)"\)/);
  assert.match(js, /postMessage\(\{\s*width,\s*height,\s*cornerRadius,\s*reducedMotion\s*\}\)/);

  assert.match(css, /\.native-glass \.companion\s*\{[^}]*border-radius:\s*22px/);
  assert.match(css, /\.native-glass \.companion\[data-compact="true"\]\s*\{[^}]*border-radius:\s*18px/);
  assert.match(css, /\.native-glass \.main-view,\s*\.native-glass \.panel\s*\{[^}]*background:\s*var\(--glass-surface\)/);
  assert.doesNotMatch(css, /\.native-glass \.main-view,\s*\.native-glass \.panel\s*\{[^}]*background:\s*var\(--surface\)/);
  assert.match(css, /\.native-glass \.companion\[data-state="fork"\] \.topbar,\s*\.native-glass \.companion\[data-state="drift"\] \.topbar\s*\{[^}]*transparent/);
});
