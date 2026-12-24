import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { cleanText, makeId, nowIso, redactSecrets, unique } from "./utils.mjs";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 1200;
const BASELINE_TIMEOUT_MS = 800;
const MAX_BUFFER = 512 * 1024;
const MAX_HASH_BYTES = 256 * 1024;
const MANIFEST_BASENAMES = new Set([
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "Cargo.toml",
  "go.mod",
  "Gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts"
]);

function hasGitRoot(startDir) {
  let current = path.resolve(startDir);
  for (let depth = 0; depth < 12; depth++) {
    if (fs.existsSync(path.join(current, ".git"))) return true;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return false;
}

function hashFileSync(projectDir, relPath) {
  try {
    const fullPath = path.join(projectDir, relPath);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return "nonfile";
    if (stat.size > MAX_HASH_BYTES) return `size:${stat.size}:${Math.floor(stat.mtimeMs)}`;
    const content = fs.readFileSync(fullPath);
    return crypto.createHash("sha1").update(content).digest("hex").slice(0, 16);
  } catch {
    return "missing";
  }
}

export function parsePorcelainZ(output) {
  const entries = [];
  const raw = String(output || "");
  if (!raw) return entries;
  const parts = raw.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i];
    if (!token || token.length < 4) continue;
    const status = token.slice(0, 2);
    const filePath = token.slice(3);
    if (!filePath) continue;
    // Rename / copy entries emit an extra NUL-terminated original path right after.
    if (status[0] === "R" || status[0] === "C" || status[1] === "R" || status[1] === "C") {
      i += 1;
    }
    entries.push({ status, path: filePath });
  }
  return entries;
}

export function captureGitBaselineSync(projectDir) {
  const root = path.resolve(projectDir);
  if (!hasGitRoot(root)) return null;
  try {
    const stdout = execFileSync("git", ["status", "--porcelain", "-z"], {
      cwd: root,
      encoding: "utf8",
      timeout: BASELINE_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const parsed = parsePorcelainZ(stdout);
    const entries = {};
    for (const item of parsed.slice(0, 200)) {
      entries[item.path] = {
        status: item.status,
        hash: hashFileSync(root, item.path)
      };
    }
    return { capturedAt: nowIso(), entries };
  } catch {
    return null;
  }
}

function isManifestPath(filePath) {
  return MANIFEST_BASENAMES.has(path.basename(filePath));
}

function extractManifestDiffLines(diffOutput, maxLines = 12, maxChars = 500) {
  const lines = String(diffOutput || "")
    .split(/\r?\n/)
    .filter((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"))
    .map((line) => cleanText(redactSecrets(line), 120))
    .filter(Boolean)
    .slice(0, maxLines);
  return lines.join(" | ").slice(0, maxChars);
}

export async function collectGitSummary(projectDir, baseline = null, options = {}) {
  const root = path.resolve(projectDir);
  if (!hasGitRoot(root)) return null;
  const timeout = Math.min(1400, Math.max(200, Number(options.timeoutMs) || GIT_TIMEOUT_MS));
  try {
    const { stdout: statusOut } = await execFileAsync("git", ["status", "--porcelain", "-z"], {
      cwd: root,
      encoding: "utf8",
      timeout,
      maxBuffer: MAX_BUFFER
    });
    const currentEntries = parsePorcelainZ(statusOut);
    if (!currentEntries.length) return null;

    const baseEntries = baseline?.entries || {};
    const changed = [];
    const trackedChanged = [];
    for (const item of currentEntries) {
      const prior = baseEntries[item.path];
      if (prior) {
        const currentHash = hashFileSync(root, item.path);
        if (prior.status === item.status && prior.hash === currentHash) continue;
      }
      changed.push(item);
      if (item.status !== "??") trackedChanged.push(item.path);
    }
    if (!changed.length) return null;

    const changedPaths = unique(changed.map((item) => cleanText(redactSecrets(item.path), 200))).slice(0, 20);

    let statText = "";
    if (trackedChanged.length) {
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["diff", "--stat", "--", ...trackedChanged.slice(0, 20)],
          { cwd: root, encoding: "utf8", timeout, maxBuffer: MAX_BUFFER }
        );
        statText = cleanText(redactSecrets(stdout), 400);
      } catch {
        statText = "";
      }
    }

    let manifestDiff = "";
    const manifestFiles = trackedChanged.filter(isManifestPath).slice(0, 4);
    if (manifestFiles.length) {
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["diff", "-U0", "--", ...manifestFiles],
          { cwd: root, encoding: "utf8", timeout, maxBuffer: MAX_BUFFER }
        );
        manifestDiff = extractManifestDiffLines(stdout, 12, 500);
      } catch {
        manifestDiff = "";
      }
    }

    const parts = [`Changed files: ${changedPaths.join(", ")}`];
    if (statText) parts.push(`Diff stat: ${statText}`);
    if (manifestDiff) parts.push(`Manifest diff: ${manifestDiff}`);
    const text = cleanText(redactSecrets(parts.join(" ; ")), 600);

    return {
      id: makeId("git"),
      kind: "git_diff",
      paths: changedPaths,
      stat: statText,
      manifestDiff,
      text,
      at: nowIso()
    };
  } catch {
    return null;
  }
}
