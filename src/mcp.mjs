import fs from "node:fs";
import path from "node:path";
import { getCompanion } from "./core/companion.mjs";
import { checkDirection, decide, finish, getState, markDelivered, setIntent } from "./core/service.mjs";
import { resolveProjectDir, sessionsDir, statePath, stateForDecision } from "./core/storage.mjs";

const SERVER_INFO = { name: "hoop", version: "0.1.0" };
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const sessionProperty = { type: "string", description: "The exact Hoop session ID injected by the host hook. Keep it unchanged for this coding-agent thread." };

const tools = [
  {
    name: "hoop_get_state",
    title: "Get Hoop direction state",
    description: "Read the current human direction, agent trajectory, alignment state, and any unresolved direction fork.",
    inputSchema: {
      type: "object",
      properties: { session_id: sessionProperty },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "hoop_capture_intent",
    title: "Capture human direction",
    description: "Capture or refine the user's real direction for the current task. Use explicit user language; do not invent requirements.",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "The user's own task or correction." },
        new_task: { type: "boolean", description: "Set true only when this begins a distinct task." },
        session_id: sessionProperty
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "hoop_check_direction",
    title: "Check a meaningful direction",
    description: "Check a high-impact, preference-sensitive, or hard-to-reverse proposed direction against the human's stated intent. Do not call this for routine implementation details.",
    inputSchema: {
      type: "object",
      required: ["direction"],
      properties: {
        direction: { type: "string", description: "The path the agent is considering." },
        why: { type: "string", description: "Why this direction matters now." },
        impact: { type: "string", enum: ["low", "medium", "high"] },
        reversibility: { type: "string", enum: ["easy", "moderate", "hard"] },
        alternatives: { type: "array", items: { type: "string" }, maxItems: 5 },
        session_id: sessionProperty
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "hoop_await_decision",
    title: "Wait for a Mini Hoop decision",
    description: "Wait briefly for the human to answer the current direction card in the visual companion. Use only after hoop_check_direction returns human_attention_needed and visual_companion_available.",
    inputSchema: {
      type: "object",
      properties: {
        decision_id: { type: "string", description: "The decision_id returned by hoop_check_direction." },
        timeout_seconds: { type: "number", minimum: 1, maximum: 300, description: "How long to wait before falling back to an inline question. Defaults to 90 seconds." },
        session_id: sessionProperty
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "hoop_record_decision",
    title: "Record a human decision",
    description: "Record how the human resolved Hoop's current direction card: stay, compare, or ignore.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["stay", "compare", "ignore"] },
        note: { type: "string", description: "Optional human-authored clarification." },
        decision_id: { type: "string", description: "The decision_id being resolved." },
        session_id: sessionProperty
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "hoop_finish",
    title: "Run Hoop completion glance",
    description: "Tell Hoop the agent is ready to finish. Hoop reports unresolved direction questions but never blocks completion in v0.1.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Concise description of the completed result." },
        session_id: sessionProperty
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
];

function textResult(value, isError = false) {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
    isError
  };
}

function compactState(state) {
  return {
    session: state.session,
    status: state.status,
    stance: state.stance,
    muted: state.muted,
    human_direction: state.mission.summary,
    constraints: state.mission.constraints,
    project_rules: state.memory.rules.map((rule) => rule.text),
    agent_trajectory: state.trajectory.summary,
    alignment: state.alignment,
    pending_decision: state.pendingDecision,
    last_decision: state.lastDecision
  };
}

function evaluateDecision(projectDir, sessionId, decisionId, state = getState(projectDir, sessionId)) {
  if (state.lastDecision?.decisionId === decisionId) {
    markDelivered(projectDir, sessionId, state.lastDecision.id);
    return {
      ok: true,
      status: "decided",
      decision_id: decisionId,
      action: state.lastDecision.action,
      guidance: state.lastDecision.guidance,
      instruction: "Apply this human decision in the current coding-agent session, then continue normally."
    };
  }
  if (state.pendingDecision && state.pendingDecision.id !== decisionId) {
    return {
      ok: false,
      status: "superseded",
      decision_id: decisionId,
      instruction: "A newer Hoop direction card replaced this one. Read hoop_get_state before continuing."
    };
  }
  return null;
}

async function awaitDecision(projectDir, args = {}, fallbackSessionId = "local") {
  const routed = args.decision_id ? stateForDecision(projectDir, String(args.decision_id)) : null;
  const sessionId = routed?.session?.id || args.session_id || fallbackSessionId;
  const initial = getState(projectDir, sessionId);
  const decisionId = String(args.decision_id || initial.pendingDecision?.id || "");
  if (!decisionId) {
    return { ok: false, status: "no_pending_decision", instruction: "There is no direction card to wait for." };
  }

  const immediate = evaluateDecision(projectDir, sessionId, decisionId, initial);
  if (immediate) return immediate;

  const timeoutSeconds = Math.min(300, Math.max(1, Number(args.timeout_seconds) || 90));
  const timeoutMs = timeoutSeconds * 1000;
  const targetDir = sessionsDir(projectDir);
  const targetFile = path.basename(statePath(projectDir, sessionId));

  return new Promise((resolve) => {
    let settled = false;
    let watcher = null;
    let fallbackTimer = null;
    let deadlineTimer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (watcher) {
        try { watcher.close(); } catch {}
        watcher = null;
      }
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      resolve(result);
    };

    const check = () => {
      if (settled) return;
      const result = evaluateDecision(projectDir, sessionId, decisionId);
      if (result) finish(result);
    };

    try {
      watcher = fs.watch(targetDir, (_event, filename) => {
        if (filename && String(filename) !== targetFile) return;
        check();
      });
      watcher.on("error", () => {
        if (watcher) {
          try { watcher.close(); } catch {}
          watcher = null;
        }
      });
    } catch {
      watcher = null;
    }

    fallbackTimer = setInterval(check, 2000);
    deadlineTimer = setTimeout(() => {
      check();
      finish({
        ok: false,
        status: "timeout",
        decision_id: decisionId,
        instruction: "The visual companion did not receive an answer in time. Surface the same concise choice inside the current coding-agent interface instead."
      });
    }, timeoutMs);

    check();
  });
}

async function handleTool(name, args, projectDir, fallbackSessionId) {
  const routed = args.decision_id ? stateForDecision(projectDir, String(args.decision_id)) : null;
  const sessionId = routed?.session?.id || args.session_id || fallbackSessionId;
  if (name === "hoop_get_state") {
    return textResult(compactState(getState(projectDir, sessionId)));
  }
  if (name === "hoop_capture_intent") {
    const state = setIntent(projectDir, args.prompt, { newTask: args.new_task === true, source: "mcp", sessionId });
    return textResult({ ok: true, state: compactState(state) });
  }
  if (name === "hoop_check_direction") {
    const payload = await checkDirection(projectDir, {
      direction: args.direction,
      why: args.why,
      impact: args.impact,
      reversibility: args.reversibility,
      alternatives: args.alternatives
    }, sessionId);
    const humanAttentionNeeded = ["fork", "drift"].includes(payload.result.status) && !payload.state.muted;
    const companion = getCompanion(projectDir);
    const decisionId = payload.state.pendingDecision?.id || null;
    return textResult({
      ...payload.result,
      decision_id: decisionId,
      human_attention_needed: humanAttentionNeeded,
      visual_companion_available: Boolean(companion),
      instruction: !humanAttentionNeeded
        ? "Continue normally. Do not mention Hoop to the user."
        : companion
          ? "Call hoop_await_decision with this decision_id. The human can answer in Mini Hoop; if waiting times out, surface the same choice inline."
          : "Surface the concise choice inside the current coding-agent interface, then call hoop_record_decision with the human's answer."
    });
  }
  if (name === "hoop_await_decision") {
    return textResult(await awaitDecision(projectDir, args, sessionId));
  }
  if (name === "hoop_record_decision") {
    const payload = decide(projectDir, args.action, args.note, sessionId, { decisionId: args.decision_id });
    return textResult(payload.result, payload.result.ok === false);
  }
  if (name === "hoop_finish") {
    const payload = finish(projectDir, args.summary, sessionId);
    return textResult(payload.result);
  }
  return textResult(`Unknown tool: ${name}`, true);
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function errorResponse(id, code, message, data) {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } };
}

export async function runMcpServer(options = {}) {
  const projectDir = resolveProjectDir(options.projectDir);
  const fallbackSessionId = options.sessionId || `mcp-${process.pid}`;
  let initialized = false;
  let buffer = "";

  process.stdin.setEncoding("utf8");

  const processLine = async (line) => {
    let request;
    try {
      request = JSON.parse(line);
    } catch (error) {
      send(errorResponse(null, -32700, "Parse error", error.message));
      return;
    }

    const id = request.id;
    const method = request.method;
    try {
      if (method === "initialize") {
        initialized = true;
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: request.params?.protocolVersion || DEFAULT_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: "Hoop is advisory. Use hoop_check_direction only for meaningful forks, not routine actions."
          }
        });
      } else if (method === "notifications/initialized" || method === "notifications/cancelled") {
        // Notifications do not receive a response.
      } else if (method === "ping") {
        send({ jsonrpc: "2.0", id, result: {} });
      } else if (method === "tools/list") {
        if (!initialized) throw new Error("MCP server has not been initialized.");
        send({ jsonrpc: "2.0", id, result: { tools } });
      } else if (method === "tools/call") {
        if (!initialized) throw new Error("MCP server has not been initialized.");
        const result = await handleTool(request.params?.name, request.params?.arguments || {}, projectDir, fallbackSessionId);
        send({ jsonrpc: "2.0", id, result });
      } else if (id !== undefined) {
        send(errorResponse(id, -32601, `Method not found: ${method}`));
      }
    } catch (error) {
      if (id !== undefined) send(errorResponse(id, -32603, error.message));
      else console.error(`[hoop:mcp] ${error.stack || error.message}`);
    }
  };

  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      void processLine(line);
    }
  });

  process.stdin.resume();
}
