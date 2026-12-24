import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getCompanion } from "../src/core/companion.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repoRoot, "bin", "hoop.mjs");
const pkgVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version;

function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: options.cwd || repoRoot,
    env: { ...process.env, ...options.env },
    encoding: "utf8",
    timeout: 15_000
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

function makeTempProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

test("CLI help and version commands succeed", () => {
  const helpResult = runCli(["help"]);
  assert.equal(helpResult.status, 0);
  assert.match(helpResult.stdout, /Usage:/);
  assert.match(helpResult.stdout, /npm start/);
  assert.match(helpResult.stdout, /hoop serve/);

  const versionResult = runCli(["version"]);
  assert.equal(versionResult.status, 0);
  assert.equal(versionResult.stdout.trim(), pkgVersion);
});

test("CLI intent, check, decide, status, stance, quiet, unquiet, and reset workflow", (t) => {
  const projectDir = makeTempProject(t);

  const intentResult = runCli(["intent", "Keep notes peer-level. Do not add separate navigation.", "--project", projectDir]);
  assert.equal(intentResult.status, 0);
  const intentJson = JSON.parse(intentResult.stdout);
  assert.match(intentJson.direction, /peer-level/i);

  const checkResult = runCli([
    "check",
    "--direction", "Create a separate excerpt subsystem with its own navigation.",
    "--impact", "high",
    "--reversibility", "hard",
    "--project", projectDir
  ]);
  assert.equal(checkResult.status, 0);
  const checkJson = JSON.parse(checkResult.stdout);
  assert.equal(checkJson.status, "fork");

  const statusResult = runCli(["status", "--project", projectDir]);
  assert.equal(statusResult.status, 0);
  const statusSummary = JSON.parse(statusResult.stdout);
  assert.equal(statusSummary.status, "fork");
  assert.notEqual(statusSummary.unresolved, "none");

  const statusJsonResult = runCli(["status", "--json", "--project", projectDir]);
  assert.equal(statusJsonResult.status, 0);
  const fullState = JSON.parse(statusJsonResult.stdout);
  assert.equal(fullState.status, "fork");
  assert.ok(fullState.pendingDecision);

  const decideResult = runCli(["decide", "stay", "--project", projectDir]);
  assert.equal(decideResult.status, 0);
  const decideJson = JSON.parse(decideResult.stdout);
  assert.equal(decideJson.ok, true);
  assert.equal(decideJson.action, "stay");

  const stanceResult = runCli(["stance", "question", "--project", projectDir]);
  assert.equal(stanceResult.status, 0);
  assert.equal(JSON.parse(stanceResult.stdout).stance, "question");

  const quietResult = runCli(["quiet", "--project", projectDir]);
  assert.equal(quietResult.status, 0);
  assert.equal(JSON.parse(quietResult.stdout).muted, true);

  const unquietResult = runCli(["unquiet", "--project", projectDir]);
  assert.equal(unquietResult.status, 0);
  assert.equal(JSON.parse(unquietResult.stdout).muted, false);

  const resetResult = runCli(["reset", "--project", projectDir]);
  assert.equal(resetResult.status, 0);
  const resetJson = JSON.parse(resetResult.stdout);
  assert.equal(resetJson.mission.raw, "");
});

test("CLI install, doctor, and uninstall manage integrations cleanly", (t) => {
  const projectDir = makeTempProject(t);

  const installResult = runCli(["install", "all", "--project", projectDir]);
  assert.equal(installResult.status, 0);
  const installed = JSON.parse(installResult.stdout);
  assert.equal(installed.installed, "all");
  assert.ok(installed.files.length > 0);

  const doctorBefore = runCli(["doctor", "--project", projectDir]);
  assert.equal(doctorBefore.status, 0);
  const reportBefore = JSON.parse(doctorBefore.stdout);
  assert.equal(reportBefore.codex.hooks, true);
  assert.equal(reportBefore.codex.mcp, true);
  assert.equal(reportBefore.claude.hooks, true);
  assert.equal(reportBefore.claude.mcp, true);
  assert.equal(reportBefore.generic.mcp, true);

  const uninstallResult = runCli(["uninstall", "all", "--project", projectDir]);
  assert.equal(uninstallResult.status, 0);

  const doctorAfter = runCli(["doctor", "--project", projectDir]);
  assert.equal(doctorAfter.status, 0);
  const reportAfter = JSON.parse(doctorAfter.stdout);
  assert.equal(reportAfter.codex.hooks, false);
  assert.equal(reportAfter.codex.mcp, false);
  assert.equal(reportAfter.claude.hooks, false);
  assert.equal(reportAfter.claude.mcp, false);
  assert.equal(reportAfter.generic.mcp, false);
});

test("CLI reports actionable errors for unknown commands and missing arguments", (t) => {
  const projectDir = makeTempProject(t);

  const unknown = runCli(["does-not-exist"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Unknown command: does-not-exist/);

  const missingIntent = runCli(["intent", "--project", projectDir]);
  assert.equal(missingIntent.status, 1);
  assert.match(missingIntent.stderr, /hoop intent/);

  const missingCheck = runCli(["check", "--project", projectDir]);
  assert.equal(missingCheck.status, 1);
  assert.match(missingCheck.stderr, /--direction/);
});

test("CLI serve fails with actionable error when explicit --port is occupied", async (t) => {
  const projectDir = makeTempProject(t);
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => blocker.close(resolve)));
  const busyPort = blocker.address().port;

  const result = runCli(["serve", "--port", String(busyPort), "--project", projectDir]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`Port ${busyPort} is already in use`));
});

test("CLI overlay falls back to an ephemeral port when default port 4317 is busy", async (t) => {
  const projectDir = makeTempProject(t);
  let blocker = net.createServer();
  try {
    await new Promise((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(4317, "127.0.0.1", resolve);
    });
  } catch (error) {
    blocker = null;
    if (error?.code !== "EADDRINUSE") throw error;
  }

  const env = { ...process.env, CI: "1" };
  delete env.HOOP_PORT;
  const child = spawn(process.execPath, [cli, "overlay", "--no-open", "--project", projectDir], {
    cwd: repoRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });

  t.after(async () => {
    if (child.exitCode === null) {
      const closed = new Promise((resolve) => child.once("close", resolve));
      child.kill();
      await closed;
    }
    if (blocker) await new Promise((resolve) => blocker.close(resolve));
  });

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });

  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const timer = setInterval(() => {
      if (stdout.includes("Press Ctrl+C to stop.")) {
        clearInterval(timer);
        resolve();
      } else if (child.exitCode !== null) {
        clearInterval(timer);
        reject(new Error(`CLI exited early (${child.exitCode}): ${stderr}`));
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for overlay output. stdout=${stdout} stderr=${stderr}`));
      }
    }, 25);
  });

  assert.match(stdout, /port 4317 was busy/i);
  const urlMatch = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  assert.ok(urlMatch, `Expected bound URL in stdout: ${stdout}`);
  const actualPort = Number(urlMatch[1]);
  assert.notEqual(actualPort, 4317);
  assert.equal(getCompanion(projectDir)?.url, `http://127.0.0.1:${actualPort}`);
});
