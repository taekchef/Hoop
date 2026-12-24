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
  assert.match(source, /accessibilityDisplayShouldReduceMotion/);
  assert.match(source, /NSAnimationContext runAnimationGroup:/);
  assert.match(source, /CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut/);
  assert.match(source, /\[self\.window\.animator setFrame:frame display:YES\]/);
});
