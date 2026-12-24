import { finish, getState, recordToolAction, setIntent } from "./core/service.mjs";
import { missionContext } from "./core/mission.mjs";
import { resolveProjectDir } from "./core/storage.mjs";
import { cleanText, readStdin, redactSecrets, unique } from "./core/utils.mjs";

const READ_ONLY_HOOK_TOOLS = new Set([
  "read", "read_file", "view_file", "list_dir", "ls", "glob", "grep",
  "grep_search", "find_by_name", "search", "web_search", "hoop_get_state"
]);
const READ_ONLY_CMD = /^(?:ls|cat|head|tail|rg|grep|find|pwd|which|wc|stat|git\s+(?:status|log|diff|show|branch))\b/;
const MUTATING_CMD = /(?:>>?|\bsed\s+-i|\brm\b|\bmv\b|\bcp\b|\btee\b|\bchmod\b|\btouch\b|\bmkdir\b|\bnpm\s+(?:i|install|uninstall|add|remove)\b|\byarn\s+(?:add|remove)\b|\bpnpm\s+(?:add|remove)\b|\bpip3?\s+install\b)/;

function hookOutput(host, eventName, additionalContext = "") {
  if (!additionalContext) return {};
  // Codex and Claude Code both accept hookSpecificOutput for UserPromptSubmit.
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext
    }
  };
}

function normalizeToolPayload(eventName, payload = {}) {
  const toolName = cleanText(
    redactSecrets(payload.tool_name || payload.toolName || payload.tool || payload.name || "tool"),
    80
  ) || "tool";
  const rawInput = payload.tool_input ?? payload.toolInput ?? payload.input ?? payload.arguments ?? {};
  const input = typeof rawInput === "string" && rawInput.trim().startsWith("{")
    ? (() => { try { return JSON.parse(rawInput); } catch { return rawInput; } })()
    : rawInput;

  const paths = [];
  const collectPath = (value) => {
    if (typeof value === "string" && value.trim()) paths.push(cleanText(redactSecrets(value), 200));
  };
  if (Array.isArray(payload.touched_paths)) payload.touched_paths.forEach(collectPath);
  if (Array.isArray(payload.touchedPaths)) payload.touchedPaths.forEach(collectPath);
  if (Array.isArray(payload.changed_paths)) payload.changed_paths.forEach(collectPath);
  if (Array.isArray(payload.changedPaths)) payload.changedPaths.forEach(collectPath);

  let commandText = "";
  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const key of ["file_path", "filePath", "path", "target_file", "targetFile"]) collectPath(input[key]);
    for (const key of ["paths", "files"]) {
      if (Array.isArray(input[key])) input[key].forEach(collectPath);
    }
    if (typeof input.patch === "string") {
      for (const match of input.patch.matchAll(/^\*\*\*\s+(?:Update|Add|Delete|Move to)\s+File:\s+(.+)$/gm)) {
        collectPath(match[1]);
      }
    }
    const rawCmd = input.command ?? input.cmd;
    if (Array.isArray(rawCmd)) commandText = rawCmd.map(String).join(" ");
    else if (typeof rawCmd === "string") commandText = rawCmd;
  } else if (typeof input === "string") {
    for (const match of input.matchAll(/^\*\*\*\s+(?:Update|Add|Delete|Move to)\s+File:\s+(.+)$/gm)) {
      collectPath(match[1]);
    }
    if (!paths.length && ["bash", "shell", "exec_command", "run_command"].includes(toolName.toLowerCase())) {
      commandText = input;
    }
  }

  const uniquePaths = unique(paths).slice(0, 12);
  const lower = toolName.toLowerCase();
  const readOnly = READ_ONLY_HOOK_TOOLS.has(lower)
    || (["bash", "shell", "shell_command", "exec_command", "run_command"].includes(lower)
      && (!commandText.trim() || (READ_ONLY_CMD.test(commandText.trim()) && !MUTATING_CMD.test(commandText))));

  const redactedCommand = commandText ? cleanText(redactSecrets(commandText), 140) : "";
  const inputSummary = typeof payload.input_summary === "string" || typeof payload.inputSummary === "string"
    ? cleanText(redactSecrets(payload.input_summary || payload.inputSummary), 180)
    : "";
  const summary = inputSummary || cleanText(
    redactedCommand
      ? `${toolName}: ${redactedCommand}`
      : uniquePaths.length
        ? `${toolName}: ${uniquePaths.join(", ")}`
        : toolName,
    180
  );

  return {
    phase: eventName,
    toolName,
    callId: cleanText(payload.tool_use_id || payload.toolCallId || payload.call_id || "", 80),
    paths: uniquePaths,
    summary,
    readOnly
  };
}

export async function runHook(options = {}) {
  const host = options.host || "generic";
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const eventName = options.event || payload.hook_event_name || payload.event_name || "";
    // Installer-generated hooks always pass the intended project root. Prefer
    // it over a host-reported cwd, which may point at a nested working folder.
    const projectDir = resolveProjectDir(options.projectDir || payload.cwd);
    const sessionId = payload.session_id || payload.sessionId || `${host}-${process.ppid}`;

    if (eventName === "UserPromptSubmit") {
      const prompt = payload.prompt || payload.user_prompt || "";
      if (prompt) {
        const current = getState(projectDir, sessionId);
        const sessionChanged = Boolean(sessionId && current.session?.id !== sessionId);
        const newTask = !current.mission.raw || sessionChanged;
        setIntent(projectDir, prompt, {
          newTask,
          source: `${host}-hook`,
          sessionId,
          host
        });
      }
      const state = getState(projectDir, sessionId);
      process.stdout.write(JSON.stringify(hookOutput(host, eventName, missionContext(state))));
      return;
    }

    if (eventName === "PreToolUse" || eventName === "PostToolUse") {
      recordToolAction(projectDir, normalizeToolPayload(eventName, payload), sessionId);
      process.stdout.write("{}");
      return;
    }

    if (eventName === "Stop") {
      const rawPaths = payload.changed_paths || payload.changedPaths || [];
      const changedPaths = Array.isArray(rawPaths) ? rawPaths.filter((item) => typeof item === "string" && item.trim()) : [];
      finish(projectDir, payload.last_assistant_message || payload.response || "", sessionId, { changedPaths });
      // Deliberately non-blocking. We record the completion glance and changed paths
      // but never return a blocking decision to the host.
      process.stdout.write("{}");
      return;
    }

    process.stdout.write("{}");
  } catch (error) {
    // Hooks must fail open. The host agent should remain usable even if Hoop is broken.
    console.error(`[hoop:hook] ${error.stack || error.message}`);
    process.stdout.write("{}");
  }
}
