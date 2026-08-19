# Hoop architecture

## Goal

Hoop adds a small outer loop around an existing coding agent without taking over its inner execution loop.

```text
Agent inner loop
model → tool → result → model

Hoop outer loop
human direction → observe proposed path → remain silent or surface one fork → retain a decision
```

## Components

### Host integration

A host integration has two independent channels:

- **lifecycle hook** — captures user prompts and completion events;
- **MCP server** — lets the host model explicitly check a consequential direction.

Hooks are intentionally thin. They translate payloads, call the shared core, and return host-compatible context. They must not contain direction logic.

### Mission state

The mission has three categories that must remain separate:

1. **Human direction** — authoritative text and explicit constraints.
2. **Agent trajectory** — the path currently being proposed.
3. **Hoop assessment** — a fallible alignment score, reasons, and advisory state.

This separation prevents the agent's interpretation from silently becoming the user's goal.

### Direction engine

v0.1 is deterministic. It detects a small set of explicit conflicts:

- peer-level model versus separate subsystem;
- reuse/preserve versus rewrite/replace;
- lightweight/quiet versus dashboard/approval workflow;
- advisory versus blocking;
- integration with an existing agent versus replacing it.

A check returns:

```json
{
  "status": "aligned | fork | drift",
  "score": 0.53,
  "reasons": ["..."],
  "advisory": true
}
```

A future semantic analyzer belongs behind the same interface.

### Persistence

State is stored in `<project>/.hoop/state.json` using atomic write-and-rename. The state file is intended to be ignored by Git.

The retained memory stores distilled, explicit rules only. It does not store a complete transcript.

### Visual companion and cross-process bridge

The companion is a local HTTP server bound to `127.0.0.1`. It serves static HTML/CSS/JS and streams state through Server-Sent Events.

The coding-agent MCP process and the visual server are separate processes, so the bridge does not rely only on an in-memory event emitter. The server watches `<project>/.hoop/state.json` and broadcasts atomic state-file changes. While it is running, it also writes a short-lived `<project>/.hoop/companion.json` heartbeat so MCP can detect whether a human-facing surface is actually available.

For a meaningful fork:

```text
hoop_check_direction
  → writes pendingDecision + returns decision_id
  → Mini Hoop receives the state through SSE
  → human clicks stay / compare / ignore
  → HTTP decision writes lastDecision
  → hoop_await_decision observes that decision_id
  → guidance returns to the same MCP session
```

If the companion is absent or the wait times out, the host falls back to asking the same concise choice inline. The UI can disappear without affecting the core; hooks and MCP continue to use the state file.

## Failure behavior

- Hook parse error → write `{}` and log to stderr.
- MCP tool error → JSON-RPC error or `isError` tool result.
- UI unavailable → MCP reports no companion and the host asks inline; no effect on ordinary agent work.
- Analyzer timeout in a future version → `unknown`, never block.
- Corrupt state → create a fresh default state and report to stderr.

## Portability contract

A new host adapter should only need to implement:

```text
UserPromptSubmit → setIntent + missionContext
Stop             → finish
MCP stdio        → point at bin/hoop.mjs mcp
Visual bridge    → optionally await a decision_id from the local companion
```

Deeper integrations may add native cards, but the shared core and tool schema remain unchanged.

## Visual surfaces

Hoop deliberately ships two surfaces over the same local state:

- `overlay.html` is the product surface. It is a small, quiet two-arc companion intended to stay beside an existing coding agent.
- `index.html` is the explanatory playground. It is useful for demos, tuning fixtures, and understanding the protocol, but it is not the normal daily workflow.

Both subscribe to the same Server-Sent Events stream and never own the coding-agent session. External MCP and hook updates are bridged into that stream by the state-file watcher.
