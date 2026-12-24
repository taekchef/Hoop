#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAnalyzerConfig } from "../src/core/analyzer.mjs";
import { formatReplayReport, runReplaySuite } from "../src/core/replay.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

let offline = false;
let record = false;
let jsonOutput = false;
let fixturesDir = path.join(root, "fixtures");
let cassettePath = path.join(root, "fixtures", "cassettes", "replay.json");

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--offline") {
    offline = true;
  } else if (arg === "--record") {
    record = true;
  } else if (arg === "--json") {
    jsonOutput = true;
  } else if (arg === "--fixtures" && args[i + 1]) {
    fixturesDir = path.resolve(args[++i]);
  } else if (arg === "--cassette" && args[i + 1]) {
    cassettePath = path.resolve(args[++i]);
  } else if (arg === "--help" || arg === "-h") {
    console.log([
      "Usage: node ./scripts/replay.mjs [options]",
      "",
      "Options:",
      "  --offline             Replay recorded cassettes with zero network calls and no API key",
      "  --record              Record/refresh cassette entries during a live model run",
      "  --fixtures <dir>      Directory containing fixture JSON files (default: fixtures/)",
      "  --cassette <file>     Path to cassette JSON file (default: fixtures/cassettes/replay.json)",
      "  --json                Emit machine-readable JSON summary instead of text report"
    ].join("\n"));
    process.exit(0);
  } else {
    console.error(`未知参数：${arg}`);
    process.exit(2);
  }
}

if (offline && record) {
  console.error("参数冲突：--offline 与 --record 不能同时使用，录制 cassette 需要连接真实模型。");
  process.exit(2);
}

const project = path.resolve(process.env.HOOP_PROJECT_DIR || process.cwd());

if (!offline) {
  const config = await getAnalyzerConfig(project);
  if (config.mode !== "model" || !config.hasApiKey) {
    console.error("语义回放未运行：请先在 Hoop 设置中连接观察模型。没有使用假响应代替模型。");
    process.exitCode = 2;
    process.exit(2);
  }
}

const result = await runReplaySuite({
  projectDir: project,
  fixturesDir,
  cassettePath,
  offline,
  record
});

if (jsonOutput) {
  const { cassette: _cassette, ...serializable } = result;
  console.log(JSON.stringify(serializable, null, 2));
} else {
  console.log(formatReplayReport(result));
}

if (!result.passed) {
  process.exitCode = 1;
}
