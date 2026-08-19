import { finish, getState, setIntent } from "./core/service.mjs";
import { missionContext } from "./core/mission.mjs";
import { resolveProjectDir } from "./core/storage.mjs";
import { readStdin } from "./core/utils.mjs";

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

export async function runHook(options = {}) {
  const host = options.host || "generic";
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const eventName = options.event || payload.hook_event_name || payload.event_name || "";
    // Installer-generated hooks always pass the intended project root. Prefer
    // it over a host-reported cwd, which may point at a nested working folder.
    const projectDir = resolveProjectDir(options.projectDir || payload.cwd);

    if (eventName === "UserPromptSubmit") {
      const prompt = payload.prompt || payload.user_prompt || "";
      if (prompt) {
        const current = getState(projectDir);
        const sessionId = payload.session_id || payload.sessionId || "";
        const sessionChanged = Boolean(sessionId && current.session?.id !== sessionId);
        const newTask = !current.mission.raw || ["dormant", "resolved"].includes(current.status) || sessionChanged;
        setIntent(projectDir, prompt, {
          newTask,
          source: `${host}-hook`,
          sessionId,
          host
        });
      }
      const state = getState(projectDir);
      process.stdout.write(JSON.stringify(hookOutput(host, eventName, missionContext(state))));
      return;
    }

    if (eventName === "Stop") {
      finish(projectDir, payload.last_assistant_message || payload.response || "");
      // v0.1 is deliberately non-blocking. We record the completion glance but
      // never return a blocking decision to the host.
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
