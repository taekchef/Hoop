import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { discoverSkins, resolveSkin } from "../src/core/skins.mjs";
import { createHoopServer } from "../src/server.mjs";
import { resolveSkin as resolveClientSkin } from "../public/core/controller.js";
import { COMPETING_DESIGNS, resolveDesignScreenshot } from "../public/competing-designs.js";

test("GET /api/skins exposes validated built-in skins and /gallery renders comparison UI", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-skins-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const base = "http://127.0.0.1:" + server.address().port;
  const skins = await fetch(base + "/api/skins").then((r) => r.json());
  assert.ok(Array.isArray(skins));
  assert.ok(skins.length >= 4, "should include default plus at least 3 built-in schools");
  assert.equal(skins[0].id, "default");
  for (const id of ["default", "c1-op1", "h-oscilloscope", "f3-swiss"]) {
    const skin = skins.find((s) => s.id === id);
    assert.ok(skin, `missing skin ${id}`);
    assert.equal((await fetch(base + skin.css)).status, 200);
    if (skin.renderer) {
      assert.equal((await fetch(base + skin.renderer)).status, 200);
    }
  }

  // ?skin=<id> and invalid ?skin= both serve overlay.html cleanly
  const overlayKnown = await fetch(base + "/?skin=c1-op1");
  assert.equal(overlayKnown.status, 200);
  assert.match(await overlayKnown.text(), /id="skinStylesheet"/);

  const overlayUnknown = await fetch(base + "/?skin=../../etc/passwd");
  assert.equal(overlayUnknown.status, 200);
  assert.equal(resolveSkin(skins, "../../etc/passwd").id, "default");
  assert.equal(resolveClientSkin(skins, "nonexistent-school").id, "default");
  assert.equal(resolveClientSkin(skins, "h-oscilloscope").id, "h-oscilloscope");

  // /gallery route serves comparison gallery
  const galleryRes = await fetch(base + "/gallery");
  assert.equal(galleryRes.status, 200);
  const galleryHtml = await galleryRes.text();
  assert.match(galleryHtml, /Hoop 多方案实机对比/);
  assert.match(galleryHtml, /gallery\.js/);

  // Path traversal protection on /skins/
  const traversal = await fetch(base + "/skins/%2e%2e/%2e%2e/package.json");
  assert.equal(traversal.status, 404);
});

test("discoverSkins skips malformed manifests and blocks asset path traversal", (t) => {
  const tmpPublic = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-pub-"));
  t.after(() => fs.rmSync(tmpPublic, { recursive: true, force: true }));

  const skinsDir = path.join(tmpPublic, "skins");
  fs.mkdirSync(path.join(skinsDir, "default"), { recursive: true });
  fs.writeFileSync(path.join(skinsDir, "default", "skin.css"), ".skin-default{}");
  fs.writeFileSync(path.join(skinsDir, "default", "manifest.json"), JSON.stringify({
    id: "default",
    name: "默认",
    school: "Base",
    css: "skin.css"
  }));

  // Malicious skin trying to escape directory
  fs.mkdirSync(path.join(skinsDir, "evil"), { recursive: true });
  fs.writeFileSync(path.join(skinsDir, "evil", "manifest.json"), JSON.stringify({
    id: "evil",
    name: "Evil",
    school: "Bad",
    css: "../../package.json"
  }));

  // Broken JSON skin
  fs.mkdirSync(path.join(skinsDir, "broken"), { recursive: true });
  fs.writeFileSync(path.join(skinsDir, "broken", "manifest.json"), "{bad json");

  const skins = discoverSkins(tmpPublic);
  assert.deepEqual(skins.map((s) => s.id), ["default"]);
});

test("competing designs dataset covers all 12 PRs (#22-#33) with graceful state fallback", () => {
  assert.equal(COMPETING_DESIGNS.length, 12);
  assert.deepEqual(
    COMPETING_DESIGNS.map((d) => d.prNumber),
    [22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33]
  );
  // C1 (#23) has no thinking screenshot; should gracefully fall back
  const c1 = COMPETING_DESIGNS.find((d) => d.code === "C1");
  const resolved = resolveDesignScreenshot(c1, "thinking");
  assert.ok(resolved.url.startsWith("https://"));
  assert.equal(resolved.isFallback, true);
  assert.equal(resolved.actualState, "idle");
});

function runCliAndCaptureUrl(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve("bin/hoop.mjs"), ...args], {
      env: { ...process.env, CI: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`CLI timed out. Output:\n${output}`));
    }, 5000);
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\S*/);
      if (match) {
        clearTimeout(timer);
        child.kill("SIGTERM");
        resolve(match[0]);
      }
    });
    child.stderr.on("data", (chunk) => { output += chunk.toString("utf8"); });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
  });
}

test("CLI overlay supports --skin <id> and --gallery flags", async () => {
  const skinUrl = await runCliAndCaptureUrl(["overlay", "--skin", "c1-op1", "--port", "0", "--no-open"]);
  assert.match(skinUrl, /\/\?skin=c1-op1$/);

  const galleryUrl = await runCliAndCaptureUrl(["overlay", "--gallery", "--port", "0", "--no-open"]);
  assert.match(galleryUrl, /\/gallery$/);
});

test("macOS companion persists HoopSelectedSkin, exposes skin submenu, and updates glassView.cornerRadius", () => {
  const source = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");
  assert.match(source, /HoopSelectedSkin/);
  assert.match(source, /\?native=1&skin=%@/);
  assert.match(source, /皮肤流派/);
  assert.match(source, /addScriptMessageHandler:self name:@"skinConfig"/);
  assert.match(source, /self\.glassView\.cornerRadius = radius/);
  assert.match(source, /window\.hoopSelectSkin/);
});
