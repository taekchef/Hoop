import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("native companion keeps system glass and does not steal focus on startup", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /NSGlassEffectView/);
  assert.match(source, /glassView\.contentView = self\.webView/);
  assert.match(source, /@available\(macOS 26\.0, \*\)/);
  assert.match(source, /NSClassFromString\(@"NSGlassEffectView"\)/);
  assert.match(source, /NSVisualEffectView/);
  assert.match(source, /NSWindowStyleMaskNonactivatingPanel/);
  assert.match(source, /canBecomeKeyWindow/);
  assert.doesNotMatch(source, /activateIgnoringOtherApps|makeKeyAndOrderFront/);
  assert.match(source, /addScriptMessageHandler:self name:@"resize"/);
});

test("macOS packaging supports standard macOS releases and arbitrary Node installations", () => {
  const plist = fs.readFileSync(new URL("../macos/Info.plist", import.meta.url), "utf8");
  assert.doesNotMatch(plist, /<key>LSMinimumSystemVersion<\/key>\s*<string>26\.0<\/string>/);
  const buildScript = fs.readFileSync(new URL("../script/build_and_run.sh", import.meta.url), "utf8");
  assert.doesNotMatch(buildScript, /-mmacosx-version-min=26\.0/);
  assert.doesNotMatch(buildScript, /未找到当前 Node\.js 的授权说明/);
});
