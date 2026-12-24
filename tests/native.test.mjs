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

test("native companion supports Stream A3 dynamic eclipse sizing and cornerRadius", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /@property\(strong\)\s+NSGlassEffectView\s+\*glassView/);
  assert.match(source, /self\.glassView\.cornerRadius\s*=/);
  assert.match(source, /message\.body\[@"radius"\]/);
  assert.match(source, /MAX\(56,\s*MIN\(408/);
  assert.match(source, /MAX\(48,\s*MIN\(660/);
});
