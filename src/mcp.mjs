import { checkDirection, decide, finish, getState, setIntent } from "./core/service.mjs";
import { resolveProjectDir } from "./core/storage.mjs";

const SERVER_INFO = { name: "hoop", version: "0.1.0" };
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

const tools = [
  {
    name: "hoop_get_state",
    title: "Get Hoop direction state",
    description: "Read the current human direction, agent trajectory, alignment state, and any unresolved direction fork.",
    inputSchema: {
      type: "object",
      properties: {},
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
        new_task: { type: "boolean", description: "Set true only when this begins a distinct task." }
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
        alternatives: { type: "array", items: { type: "string" }, maxItems: 5 }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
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
        note: { type: "string", description: "Optional human-authored clarification." }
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
        summary: { type: "string", description: "Concise description of the completed result." }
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
    status: state.status,
    stance: state.stance,
    muted: state.muted,
    human_direction: state.mission.summary,
    constraints: state.mission.constraints,
    project_rules: state.memory.rules.map((rule) => rule.text),
    agent_trajectory: state.trajectory.summary,
    alignment: state.alignment,
    pending_decision: state.pendingDecision
  };
}

function handleTool(name, args, projectDir) {
  if (name === "hoop_get_state") {
    return textResult(compactState(getState(projectDir)));
  }
  if (name === "hoop_capture_intent") {
    const state = setIntent(projectDir, args.prompt, { newTask: args.new_task === true, source: "mcp" });
    return textResult({ ok: true, state: compactState(state) });
  }
  if (name === "hoop_check_direction") {
    const payload = checkDirection(projectDir, {
      direction: args.direction,
      why: args.why,
      impact: args.impact,
      reversibility: args.reversibility,
      alternatives: args.alternatives
    });
    return textResult({
      ...payload.result,
      human_attention_needed: ["fork", "drift"].includes(payload.result.status) && !payload.state.muted,
      instruction: payload.result.status === "aligned"
        ? "Continue normally. Do not mention Hoop to the user."
        : "Surface the concise choice to the user without blocking unrelated work."
    });
  }
  if (name === "hoop_record_decision") {
    const payload = decide(projectDir, args.action, args.note);
    return textResult(payload.result, payload.result.ok === false);
  }
  if (name === "hoop_finish") {
    const payload = finish(projectDir, args.summary);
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
  let initialized = false;
  let buffer = "";

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let request;
      try {
        request = JSON.parse(line);
      } catch (error) {
        send(errorResponse(null, -32700, "Parse error", error.message));
        continue;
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
          const result = handleTool(request.params?.name, request.params?.arguments || {}, projectDir);
          send({ jsonrpc: "2.0", id, result });
        } else if (id !== undefined) {
          send(errorResponse(id, -32601, `Method not found: ${method}`));
        }
      } catch (error) {
        if (id !== undefined) send(errorResponse(id, -32603, error.message));
        else console.error(`[hoop:mcp] ${error.stack || error.message}`);
      }
    }
  });

  process.stdin.resume();
}
