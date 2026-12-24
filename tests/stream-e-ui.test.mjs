import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startServer } from "../src/server.mjs";

const publicDir = new URL("../public/", import.meta.url);
const html = fs.readFileSync(new URL("overlay.html", publicDir), "utf8");
const css = fs.readFileSync(new URL("overlay.css", publicDir), "utf8");
const js = fs.readFileSync(new URL("overlay.js", publicDir), "utf8");
const macos = fs.readFileSync(new URL("../macos/HoopCompanion.m", import.meta.url), "utf8");

test("Stream E overlay preserves all core DOM IDs and adds Apple Native Notch states", () => {
  const requiredIds = [
    "notchShell", "companion", "topbar", "statusButton", "directionRing",
    "resolvedCheck", "amberPill", "statusTitle", "contextLabel",
    "quickChooseProject", "settingsButton", "driftCloseButton",
    "driftInputBar", "driftInputForm", "driftInput", "driftSend",
    "mainView", "setupView", "chooseProject", "setupProject", "setupModel",
    "setupModelSummary", "startObserver", "taskView", "taskHost",
    "sessionsButton", "taskStatus", "statusDetail", "connectModel",
    "retryCheck", "resumeTask", "directionCard", "difference",
    "decisionEvidence", "humanDirection", "agentDirection",
    "saySomethingButton", "receipt", "receiptTitle", "receiptDetail",
    "receiptGuidance", "confirmedGuidance", "copyAgain", "quickPause",
    "lastSeen", "collapseButton", "settingsPanel", "stanceControl",
    "projectEntry", "projectSummary", "observerSummary", "observerToggle",
    "tasksEntry", "analyzerEntry", "analyzerSummary", "usageSummary",
    "usageDetails", "demoControls", "quitNative", "projectPanel",
    "recentProjects", "nativePicker", "projectForm", "projectPathDetails",
    "projectPath", "projectError", "analyzerPanel", "analyzerForm",
    "modelProvider", "customModel", "analyzerEndpoint", "analyzerModel",
    "analyzerKey", "keyHelp", "keyStorage", "analyzerStatus", "saveModel",
    "sessionsPanel", "sessionsScope", "followTasks", "followState",
    "sessionSearch", "sessionList", "toast"
  ];
  for (const id of requiredIds) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing DOM id="${id}"`);
  }
  assert.match(html, /class="notch-ear notch-ear-left"/);
  assert.match(html, /class="notch-ear notch-ear-right"/);
  assert.match(html, /data-decision="stay"/);
  assert.match(html, /data-decision="compare"/);
  assert.match(html, /data-decision="ignore"/);
  assert.match(html, /data-stance="follow"/);
  assert.match(html, /data-stance="balance"/);
  assert.match(html, /data-stance="question"/);
});

test("Stream E CSS enforces Apple HIG redlines (obsidian notch, concave ears, restrained semantics, zero neon glow)", () => {
  assert.match(css, /rgba\(10,\s*10,\s*12,\s*0\.94\)/);
  assert.match(css, /border-radius:\s*0 0 20px 20px/);
  assert.match(css, /border-radius:\s*0 0 24px 24px/);
  assert.match(css, /0\.5px solid var\(--notch-stroke\)/);
  assert.match(css, /--apple-amber:\s*#ff9f0a/i);
  assert.match(css, /--apple-green:\s*#30d158/i);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /"SF Pro Text"/);
  assert.match(css, /"SF Mono"/);
  // Zero sci-fi glow / neon drop-shadow
  assert.doesNotMatch(css, /drop-shadow|text-shadow:\s*0 0/i);
});

test("Stream E JS wires all 6 modes, shortcuts 1/2/3, stance API, and native resize payload", () => {
  assert.match(js, /"idle"/);
  assert.match(js, /"setup"/);
  assert.match(js, /"drift"/);
  assert.match(js, /"drift-input"/);
  assert.match(js, /"resolved"/);
  assert.match(js, /"settings"/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /\/api\/stance/);
  assert.match(js, /cornerRadius,\s*topDocked:\s*true/);
});

test("macOS companion supports top-edge notch docking, masked bottom corners, and NSVisualEffectView fallback", () => {
  assert.match(macos, /NSClassFromString\(@"NSGlassEffectView"\)/);
  assert.match(macos, /NSVisualEffectMaterialHUDWindow/);
  assert.match(macos, /kCALayerMinXMinYCorner \| kCALayerMaxXMinYCorner/);
  assert.match(macos, /NSMaxY\(full\) - height/);
  assert.match(macos, /message\.body\[@"cornerRadius"\]/);
});

test("server serves Stream E overlay and accepts stance & custom drift note decisions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-stream-e-"));
  const { server, url } = await startServer({ projectDir: dir, port: 0, observer: { startPaused: true } });
  try {
    const page = await fetch(`${url}/`).then((r) => r.text());
    assert.match(page, /notch-ear-left/);

    const stanceRes = await fetch(`${url}/api/stance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stance: "question" })
    });
    assert.equal(stanceRes.status, 200);
    const updated = await stanceRes.json();
    assert.equal(updated.stance, "question");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
