import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));

test("native companion keeps system glass, falls back to NSVisualEffectView, and does not steal focus on startup", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /NSGlassEffectView/);
  assert.match(source, /glassView\.contentView = self\.webView/);
  assert.match(source, /#if defined\(__MAC_26_0\) && __MAC_OS_X_VERSION_MAX_ALLOWED >= __MAC_26_0/);
  assert.match(source, /@available\(macOS 26\.0, \*\)/);
  assert.match(source, /NSVisualEffectView/);
  assert.match(source, /effectView\.layer\.cornerRadius = 20/);
  assert.match(source, /effectView\.layer\.masksToBounds = YES/);
  assert.match(source, /\[effectView addSubview:self\.webView\]/);
  assert.match(source, /\[rootView addSubview:dragView positioned:NSWindowAbove relativeTo:containerView\]/);
  assert.match(source, /NSWindowStyleMaskNonactivatingPanel/);
  assert.match(source, /canBecomeKeyWindow/);
  assert.doesNotMatch(source, /activateIgnoringOtherApps|makeKeyAndOrderFront/);
  assert.match(source, /addScriptMessageHandler:self name:@"resize"/);
});

test("macOS Info.plist and build script target macOS 13+ with symlink-safe Node bundling", () => {
  const plist = fs.readFileSync(new URL("../macos/Info.plist", import.meta.url), "utf8");
  assert.match(plist, /<key>LSMinimumSystemVersion<\/key>\s*<string>13\.0<\/string>/);

  const buildScript = fs.readFileSync(new URL("../script/build_and_run.sh", import.meta.url), "utf8");
  assert.match(buildScript, /MACOS_MIN_VERSION="\$\{HOOP_MACOS_MIN_VERSION:-13\.0\}"/);
  assert.match(buildScript, /-mmacosx-version-min="\$MACOS_MIN_VERSION"/);
  assert.doesNotMatch(buildScript, /-mmacosx-version-min=26\.0/);
  assert.match(buildScript, /realpathSync\(process\.execPath\)/);
  assert.match(buildScript, /HOOP_NODE_LICENSE/);
  assert.match(buildScript, /\$NODE_PREFIX\/LICENSE/);
  assert.match(buildScript, /\$NODE_PREFIX\/share\/doc\/node\/LICENSE/);
  assert.match(buildScript, /\$NODE_PREFIX\/share\/licenses\/nodejs\/LICENSE/);
  assert.match(buildScript, /"\$MODE" == "--package" \|\| "\$MODE" == "--release"/);
  assert.match(buildScript, /20\.3\.0/);

  const launcher = fs.readFileSync(new URL("../Run Hoop.command", import.meta.url), "utf8");
  assert.match(launcher, /Node\.js 20\.3\.0/);
  assert.match(launcher, /minor >= 3/);
});

test("build script and Run Hoop.command reject Node.js versions below 20.3.0", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-node-check-"));
  try {
    const fakeNode = path.join(tempDir, "node");
    fs.writeFileSync(
      fakeNode,
      [
        "#!/usr/bin/env bash",
        `REAL_NODE=${JSON.stringify(process.execPath)}`,
        'MOCK_VER="${MOCK_NODE_VERSION:-20.2.0}"',
        'if [[ "${1:-}" == "--version" ]]; then echo "v$MOCK_VER"; exit 0; fi',
        'if [[ "${1:-}" == "-p" ]]; then exec "$REAL_NODE" -e "Object.defineProperty(process.versions, \'node\', { value: process.env.MOCK_NODE_VERSION, configurable: true }); console.log(eval(process.argv[1]));" "$2"; fi',
        'if [[ "${1:-}" == "-e" ]]; then exec "$REAL_NODE" -e "Object.defineProperty(process.versions, \'node\', { value: process.env.MOCK_NODE_VERSION, configurable: true }); eval(process.argv[1]);" "$2"; fi',
        'exec "$REAL_NODE" "$@"'
      ].join("\n"),
      { mode: 0o755 }
    );

    for (const version of ["18.20.0", "20.0.0", "20.2.9"]) {
      const env = {
        ...process.env,
        MOCK_NODE_VERSION: version,
        PATH: `${tempDir}:${process.env.PATH ?? ""}`
      };

      const buildResult = spawnSync("bash", [path.join(rootDir, "script/build_and_run.sh"), "--build"], {
        cwd: rootDir,
        env,
        encoding: "utf8"
      });
      assert.notEqual(buildResult.status, 0, `expected build_and_run.sh to reject Node ${version}`);
      assert.match(buildResult.stderr, /20\.3\.0/);

      const launcherResult = spawnSync("bash", [path.join(rootDir, "Run Hoop.command")], {
        cwd: rootDir,
        env,
        input: "\n",
        encoding: "utf8"
      });
      assert.notEqual(launcherResult.status, 0, `expected Run Hoop.command to reject Node ${version}`);
      assert.match(launcherResult.stdout, /Node\.js 20\.3\.0/);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
