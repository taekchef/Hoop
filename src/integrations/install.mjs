import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quoteShell } from "../core/utils.mjs";

const HOOP_MARKER_START = "# >>> hoop-agent-loop v0.1";
const HOOP_MARKER_END = "# <<< hoop-agent-loop v0.1";

function runtimePaths() {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const binPath = path.resolve(moduleDir, "../../bin/hoop.mjs");
  return { nodePath: process.execPath, binPath };
}

function ensureParent(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const backupPath = `${file}.hoop-backup`;
  if (!fs.existsSync(backupPath)) fs.copyFileSync(file, backupPath);
  return backupPath;
}

function readJson(file, fallback = {}) {
  if (!fs.existsSync(file)) return structuredClone(fallback);
  const text = fs.readFileSync(file, "utf8").trim();
  if (!text) return structuredClone(fallback);
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} must contain a JSON object.`);
  return parsed;
}

function writeJson(file, value) {
  ensureParent(file);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function hookCommand(host, projectDir) {
  const { nodePath, binPath } = runtimePaths();
  return `${quoteShell(nodePath)} ${quoteShell(binPath)} hook --host ${host} --project ${quoteShell(projectDir)}`;
}

function addCommandHook(settings, event, command, timeout = 2) {
  settings.hooks ||= {};
  settings.hooks[event] ||= [];
  const groups = settings.hooks[event];
  const exists = groups.some((group) => (group.hooks || []).some((hook) => hook.command === command));
  if (!exists) groups.push({ hooks: [{ type: "command", command, timeout }] });
}

const HOOK_EVENTS = [
  { name: "UserPromptSubmit", timeout: 2 },
  { name: "PreToolUse", timeout: 2 },
  { name: "PostToolUse", timeout: 2 },
  { name: "Stop", timeout: 3 }
];

function installedHookEvents(settings, host) {
  if (!settings?.hooks || typeof settings.hooks !== "object") return [];
  return Object.entries(settings.hooks)
    .filter(([, groups]) =>
      (groups || []).some((group) =>
        (group.hooks || []).some((hook) => {
          const command = String(hook.command || "");
          return command.includes("hoop.mjs hook --host ") && (!host || command.includes(`--host ${host}`));
        })
      )
    )
    .map(([event]) => event);
}

function hasHoopHook(settings, host) {
  return installedHookEvents(settings, host).length > 0;
}

function removeHoopHooks(settings) {
  if (!settings.hooks) return settings;
  for (const [event, groups] of Object.entries(settings.hooks)) {
    const filteredGroups = (groups || [])
      .map((group) => ({
        ...group,
        hooks: (group.hooks || []).filter((hook) => {
          const command = String(hook.command || "");
          return !/hoop\.mjs(?:['"])?\s+hook\s+--host\b/.test(command);
        })
      }))
      .filter((group) => group.hooks.length > 0);
    if (filteredGroups.length) settings.hooks[event] = filteredGroups;
    else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  return settings;
}

function removeMarkedToml(text) {
  const escapedStart = HOOP_MARKER_START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedEnd = HOOP_MARKER_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`\\n?${escapedStart}[\\s\\S]*?${escapedEnd}\\n?`, "g"), "\n").trimEnd();
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function isHoopMcpDefinition(definition) {
  if (!definition || typeof definition !== "object") return false;
  const args = Array.isArray(definition.args) ? definition.args.map(String) : [];
  return args.includes("mcp") && args.some((value) => /(?:^|[\\/])bin[\\/]hoop\.mjs$/.test(value));
}

function chooseJsonMcpKey(servers) {
  const candidates = ["hoop", "hoop-agent-loop", "hoop-agent-loop-2"];
  for (const key of candidates) {
    if (!servers[key] || isHoopMcpDefinition(servers[key])) return key;
  }
  throw new Error("Cannot install Hoop: MCP server names hoop, hoop-agent-loop, and hoop-agent-loop-2 are already in use.");
}

function chooseTomlMcpKey(text) {
  const occupied = new Set(
    [...String(text).matchAll(/^\s*\[mcp_servers\.([A-Za-z0-9_-]+)\]\s*$/gm)].map((match) => match[1])
  );
  return ["hoop", "hoop_agent_loop", "hoop_agent_loop_2"].find((key) => !occupied.has(key));
}

function installCodex(projectDir) {
  const changes = [];
  const hooksFile = path.join(projectDir, ".codex", "hooks.json");
  backup(hooksFile);
  const hooks = readJson(hooksFile);
  const command = hookCommand("codex", projectDir);
  for (const event of HOOK_EVENTS) addCommandHook(hooks, event.name, command, event.timeout);
  writeJson(hooksFile, hooks);
  changes.push(path.relative(projectDir, hooksFile));

  const configFile = path.join(projectDir, ".codex", "config.toml");
  backup(configFile);
  const existing = fs.existsSync(configFile) ? fs.readFileSync(configFile, "utf8") : "";
  const withoutOld = removeMarkedToml(existing);
  const { nodePath, binPath } = runtimePaths();
  const mcpKey = chooseTomlMcpKey(withoutOld);
  if (!mcpKey) throw new Error("Cannot install Hoop: no available Codex MCP server name.");
  const block = [
    HOOP_MARKER_START,
    `[mcp_servers.${mcpKey}]`,
    `command = ${tomlString(nodePath)}`,
    `args = [${tomlString(binPath)}, "mcp", "--project", ${tomlString(projectDir)}]`,
    "startup_timeout_sec = 5",
    "tool_timeout_sec = 180",
    HOOP_MARKER_END
  ].join("\n");
  const next = `${withoutOld}${withoutOld.trim() ? "\n\n" : ""}${block}\n`;
  ensureParent(configFile);
  fs.writeFileSync(configFile, next, "utf8");
  changes.push(path.relative(projectDir, configFile));
  return changes;
}

function installClaude(projectDir) {
  const changes = [];
  const settingsFile = path.join(projectDir, ".claude", "settings.json");
  backup(settingsFile);
  const settings = readJson(settingsFile);
  const command = hookCommand("claude", projectDir);
  for (const event of HOOK_EVENTS) addCommandHook(settings, event.name, command, event.timeout);
  writeJson(settingsFile, settings);
  changes.push(path.relative(projectDir, settingsFile));

  const mcpFile = path.join(projectDir, ".mcp.json");
  backup(mcpFile);
  const mcp = readJson(mcpFile);
  mcp.mcpServers ||= {};
  const mcpKey = chooseJsonMcpKey(mcp.mcpServers);
  const { nodePath, binPath } = runtimePaths();
  mcp.mcpServers[mcpKey] = {
    type: "stdio",
    command: nodePath,
    args: [binPath, "mcp", "--project", projectDir]
  };
  writeJson(mcpFile, mcp);
  changes.push(path.relative(projectDir, mcpFile));
  return changes;
}

function installGeneric(projectDir) {
  const file = path.join(projectDir, ".hoop", "mcp.json");
  const { nodePath, binPath } = runtimePaths();
  writeJson(file, {
    name: "hoop",
    transport: "stdio",
    command: nodePath,
    args: [binPath, "mcp", "--project", projectDir],
    note: "Copy this stdio MCP definition into any MCP-compatible coding agent."
  });
  return [path.relative(projectDir, file)];
}

function uninstallCodex(projectDir) {
  const changes = [];
  const hooksFile = path.join(projectDir, ".codex", "hooks.json");
  if (fs.existsSync(hooksFile)) {
    const hooks = removeHoopHooks(readJson(hooksFile));
    writeJson(hooksFile, hooks);
    changes.push(path.relative(projectDir, hooksFile));
  }
  const configFile = path.join(projectDir, ".codex", "config.toml");
  if (fs.existsSync(configFile)) {
    const next = `${removeMarkedToml(fs.readFileSync(configFile, "utf8")).trimEnd()}\n`;
    fs.writeFileSync(configFile, next, "utf8");
    changes.push(path.relative(projectDir, configFile));
  }
  return changes;
}

function uninstallGeneric(projectDir) {
  const file = path.join(projectDir, ".hoop", "mcp.json");
  if (!fs.existsSync(file)) return [];
  fs.rmSync(file, { force: true });
  return [path.relative(projectDir, file)];
}

function uninstallClaude(projectDir) {
  const changes = [];
  const settingsFile = path.join(projectDir, ".claude", "settings.json");
  if (fs.existsSync(settingsFile)) {
    const settings = removeHoopHooks(readJson(settingsFile));
    writeJson(settingsFile, settings);
    changes.push(path.relative(projectDir, settingsFile));
  }
  const mcpFile = path.join(projectDir, ".mcp.json");
  if (fs.existsSync(mcpFile)) {
    const mcp = readJson(mcpFile);
    for (const [key, definition] of Object.entries(mcp.mcpServers || {})) {
      if (isHoopMcpDefinition(definition)) delete mcp.mcpServers[key];
    }
    if (mcp.mcpServers && !Object.keys(mcp.mcpServers).length) delete mcp.mcpServers;
    writeJson(mcpFile, mcp);
    changes.push(path.relative(projectDir, mcpFile));
  }
  return changes;
}

export function install(host, projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  fs.mkdirSync(path.join(root, ".hoop"), { recursive: true });
  if (host === "codex") return installCodex(root);
  if (host === "claude") return installClaude(root);
  if (host === "generic") return installGeneric(root);
  if (host === "all") return [...installCodex(root), ...installClaude(root), ...installGeneric(root)];
  throw new Error(`Unsupported installer: ${host}. Use codex, claude, generic, or all.`);
}

export function uninstall(host, projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  if (host === "codex") return uninstallCodex(root);
  if (host === "claude") return uninstallClaude(root);
  if (host === "generic") return uninstallGeneric(root);
  if (host === "all") return [...uninstallCodex(root), ...uninstallClaude(root), ...uninstallGeneric(root)];
  throw new Error(`Unsupported uninstaller: ${host}. Use codex, claude, generic, or all.`);
}

export function doctor(projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  const codexHooksFile = path.join(root, ".codex", "hooks.json");
  const claudeSettingsFile = path.join(root, ".claude", "settings.json");
  const codexHookEvents = fs.existsSync(codexHooksFile) ? installedHookEvents(readJson(codexHooksFile), "codex") : [];
  const claudeHookEvents = fs.existsSync(claudeSettingsFile) ? installedHookEvents(readJson(claudeSettingsFile), "claude") : [];
  return {
    project: root,
    node: process.version,
    codex: {
      hooks: codexHookEvents.length > 0,
      hookEvents: codexHookEvents,
      mcp: fs.existsSync(path.join(root, ".codex", "config.toml"))
        && fs.readFileSync(path.join(root, ".codex", "config.toml"), "utf8").includes(HOOP_MARKER_START)
    },
    claude: {
      hooks: claudeHookEvents.length > 0,
      hookEvents: claudeHookEvents,
      mcp: fs.existsSync(path.join(root, ".mcp.json"))
        && Object.values(readJson(path.join(root, ".mcp.json")).mcpServers || {}).some(isHoopMcpDefinition)
    },
    generic: {
      mcp: fs.existsSync(path.join(root, ".hoop", "mcp.json"))
    },
    state: fs.existsSync(path.join(root, ".hoop", "sessions"))
      && fs.readdirSync(path.join(root, ".hoop", "sessions")).some((name) => name.endsWith(".json"))
  };
}
