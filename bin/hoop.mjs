#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addRuleForProject, checkDirection, decide, getState, listRules, removeRuleForProject, reset, setIntent, setMuted, setStance } from "../src/core/service.mjs";
import { parseFlag, hasFlag } from "../src/core/utils.mjs";
import { doctor, install, uninstall } from "../src/integrations/install.mjs";
import { runHook } from "../src/hooks.mjs";
import { runMcpServer } from "../src/mcp.mjs";
import { startServer } from "../src/server.mjs";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const args = process.argv.slice(2);
const command = args[0] || "help";
const rest = args.slice(1);

function projectDir() {
  return path.resolve(parseFlag(rest, "--project", process.env.HOOP_PROJECT_DIR || process.cwd()));
}

function print(value) {
  process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`);
}

function launchDetached(executable, spawnArgs) {
  const child = spawn(executable, spawnArgs, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

function openBrowser(url, options = {}) {
  if (hasFlag(rest, "--no-open") || process.env.CI) return;

  if (options.appMode && process.platform === "darwin") {
    const browsers = [
      ["Google Chrome", "/Applications/Google Chrome.app"],
      ["Chromium", "/Applications/Chromium.app"],
      ["Microsoft Edge", "/Applications/Microsoft Edge.app"]
    ];
    const browser = browsers.find(([, appPath]) => fs.existsSync(appPath));
    if (browser) {
      launchDetached("open", ["-na", browser[0], "--args", `--app=${url}`, "--window-size=392,480"]);
      return;
    }
  }

  const command = process.platform === "darwin"
    ? ["open", [url]]
    : process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : ["xdg-open", [url]];
  launchDetached(command[0], command[1]);
}

function help() {
  print(`
Hoop ${VERSION} — a lightweight direction layer for coding agents

Usage:
  hoop overlay                      Start the lightweight Mini Hoop companion
  hoop serve [--port 4317]          Start the local server without opening a window
  hoop intent "<your direction>"     Capture a task direction
  hoop check --direction "<path>"    Check an agent direction
  hoop decide stay|compare|ignore [--note "..."] [--retain-rule]
                                    Resolve the current direction card
  hoop rules list|add|remove        Manage cross-session project rules (.hoop/rules.json)
  hoop status [--json]              Show the current state
  hoop stance follow|balance|question
  hoop quiet | hoop unquiet         Mute or unmute the current task
  hoop install codex|claude|generic|all [--project .]
  hoop uninstall codex|claude|generic|all [--project .]
  hoop doctor [--project .]         Inspect local integration files
  hoop reset                        Clear the current local state
  hoop mcp                          Run the stdio MCP server
  hoop hook --host codex|claude     Run one lifecycle hook from stdin

First try:
  npm run overlay

Then integrate into a project:
  node /path/to/hoop/bin/hoop.mjs install all --project /path/to/project
`);
}

async function runWeb(mode) {
  const port = Number(parseFlag(rest, "--port", process.env.HOOP_PORT || 4317));
  const host = String(parseFlag(rest, "--host", "127.0.0.1"));
  const started = await startServer({ port, host, projectDir: projectDir(), surface: mode, needsSelection: hasFlag(rest, "--setup") });
  const url = started.url;
  const label = mode === "overlay" ? "Mini Hoop" : "companion";
  print(`\n  ◌ ${label} is running\n`);
  print(`  ${url}`);
  print(`  project: ${started.projectDir}`);
  print("  Press Ctrl+C to stop.\n");
  if (mode === "overlay") openBrowser(url, { appMode: true });
  const shutdown = () => {
    started.server.close(() => process.exit(0));
    started.server.closeAllConnections();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

try {
  if (["help", "--help", "-h"].includes(command)) {
    help();
  } else if (["version", "--version", "-v"].includes(command)) {
    print(VERSION);
  } else if (["overlay", "serve"].includes(command)) {
    await runWeb(command);
  } else if (command === "intent") {
    const prompt = rest.filter((part) => !part.startsWith("--") && part !== parseFlag(rest, "--project")).join(" ");
    if (!prompt) throw new Error("Provide the direction text after `hoop intent`.");
    const state = setIntent(projectDir(), prompt, { newTask: !hasFlag(rest, "--refine"), source: "cli" });
    print({ status: state.status, direction: state.mission.summary, constraints: state.mission.constraints });
  } else if (command === "check") {
    const direction = parseFlag(rest, "--direction", rest.find((part) => !part.startsWith("--")) || "");
    if (!direction) throw new Error("Use `--direction \"the path being considered\"`.");
    const payload = await checkDirection(projectDir(), {
      direction,
      why: parseFlag(rest, "--why", ""),
      impact: parseFlag(rest, "--impact", "medium"),
      reversibility: parseFlag(rest, "--reversibility", "easy")
    });
    print(payload.result);
  } else if (command === "decide") {
    const action = rest[0];
    const sessionId = String(parseFlag(rest, "--session", "local") || "local");
    const payload = decide(projectDir(), action, parseFlag(rest, "--note", ""), sessionId, {
      decisionId: parseFlag(rest, "--decision-id", undefined),
      retainRule: hasFlag(rest, "--retain-rule")
    });
    print(payload.result);
  } else if (command === "rules") {
    const subcommand = rest[0] || "list";
    const subRest = rest.slice(1);
    const positional = [];
    for (let i = 0; i < subRest.length; i++) {
      if (subRest[i] === "--project") { i++; continue; }
      if (subRest[i].startsWith("--")) continue;
      positional.push(subRest[i]);
    }
    if (subcommand === "list") {
      print({ rules: listRules(projectDir()) });
    } else if (subcommand === "add") {
      const text = positional.join(" ").trim();
      if (!text) throw new Error("Provide the rule text after `hoop rules add`.");
      print(addRuleForProject(projectDir(), text, "cli"));
    } else if (subcommand === "remove") {
      const id = positional[0];
      if (!id) throw new Error("Provide the rule ID after `hoop rules remove`.");
      const removed = removeRuleForProject(projectDir(), id);
      if (!removed.ok) throw new Error(`Rule not found: ${id}`);
      print(removed);
    } else {
      throw new Error(`Unknown rules subcommand: ${subcommand}. Use list, add, or remove.`);
    }
  } else if (command === "status") {
    const state = getState(projectDir());
    if (hasFlag(rest, "--json")) print(state);
    else print({
      project: state.project.name,
      status: state.status,
      stance: state.stance,
      muted: state.muted,
      human_direction: state.mission.summary || "—",
      agent_trajectory: state.trajectory.summary || "—",
      checked: state.alignment.score !== null,
      unresolved: state.pendingDecision?.title || "none",
      retained_rules: state.memory.rules.map((rule) => rule.text)
    });
  } else if (command === "stance") {
    const state = setStance(projectDir(), rest[0]);
    print({ stance: state.stance });
  } else if (command === "quiet" || command === "unquiet") {
    const state = setMuted(projectDir(), command === "quiet");
    print({ muted: state.muted });
  } else if (command === "reset") {
    print(reset(projectDir()));
  } else if (command === "install") {
    const host = rest[0] || "all";
    const changes = install(host, projectDir());
    print({ installed: host, project: projectDir(), files: changes });
  } else if (command === "uninstall") {
    const host = rest[0] || "all";
    const changes = uninstall(host, projectDir());
    print({ uninstalled: host, project: projectDir(), files: changes });
  } else if (command === "doctor") {
    print(doctor(projectDir()));
  } else if (command === "mcp") {
    await runMcpServer({ projectDir: projectDir() });
  } else if (command === "hook") {
    await runHook({ host: parseFlag(rest, "--host", "generic"), projectDir: projectDir() });
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
} catch (error) {
  process.stderr.write(`Hoop: ${error.message}\n`);
  process.exitCode = 1;
}
