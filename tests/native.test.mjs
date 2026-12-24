import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("native companion uses frameless transparent panel without glass blur and does not steal focus", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.doesNotMatch(source, /NSGlassEffectView/);
  assert.doesNotMatch(source, /NSVisualEffectView/);
  assert.match(source, /\[rootView addSubview:self\.webView\]/);
  assert.match(source, /NSWindowStyleMaskNonactivatingPanel/);
  assert.match(source, /canBecomeKeyWindow/);
  assert.doesNotMatch(source, /activateIgnoringOtherApps|makeKeyAndOrderFront/);
  assert.match(source, /addScriptMessageHandler:self name:@"resize"/);
  assert.match(source, /MAX\(176,\s*MIN\(440/);
  assert.match(source, /MAX\(36,\s*MIN\(676/);
});
