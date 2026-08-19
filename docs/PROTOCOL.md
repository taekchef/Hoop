# Hoop protocol and state model

## Stable operations

The core exposes five semantic operations independent of transport:

```text
getState(project)
setIntent(project, prompt, options)
checkDirection(project, proposal)
decide(project, action, note)
finish(project, summary)
```

The CLI, HTTP server, hooks, and MCP server all call these same operations.

## State shape

The persisted shape is versioned with `schemaVersion`.

```json
{
  "schemaVersion": 1,
  "status": "aligned",
  "stance": "balance",
  "muted": false,
  "mission": {
    "raw": "...",
    "summary": "...",
    "constraints": []
  },
  "trajectory": {
    "summary": "...",
    "impact": "medium",
    "reversibility": "easy"
  },
  "alignment": {
    "score": 1,
    "reasons": []
  },
  "pendingDecision": null,
  "lastDecision": {
    "id": "decision-event-id",
    "decisionId": "pending-decision-id",
    "action": "stay",
    "guidance": "Keep the peer-level model..."
  },
  "memory": { "rules": [] },
  "suppressed": [],
  "timeline": []
}
```

## State transitions

```text
dormant
  └─ capture intent → listening → aligned

aligned
  ├─ aligned check → aligned
  ├─ meaningful check → fork
  └─ strong conflict → drift

fork / drift
  ├─ stay → resolved
  ├─ compare → fork
  └─ ignore → aligned + suppression signature

resolved
  └─ new task → listening → aligned
```

No transition grants or removes host permissions.

## MCP transport

`hoop mcp` is a stdio server using newline-delimited JSON-RPC. It supports:

- `initialize`;
- `notifications/initialized`;
- `ping`;
- `tools/list`;
- `tools/call`.

The six tools include `hoop_await_decision`. When Mini Hoop is running, the agent can check a direction, wait on the returned `decision_id`, and receive the human's click as steering guidance in the same MCP session. If the visual companion is absent or the wait expires, the tool instructs the host to ask the same question inline.

The server writes protocol messages to stdout and diagnostics to stderr.

The six v0.1 tools are:

```text
hoop_get_state
hoop_capture_intent
hoop_check_direction
hoop_await_decision
hoop_record_decision
hoop_finish
```

When `hoop_check_direction` finds a fork or drift, it returns a `decision_id`. If a live visual companion is detected, the host calls `hoop_await_decision`. The wait resolves when the human clicks the matching Mini Hoop card, returning the action and concrete guidance to the same agent session. If no companion is available or the wait times out, the host asks inline and records the answer with `hoop_record_decision`.

## Cross-process visual bridge

The MCP process and visual server coordinate only through short-lived local files:

```text
.hoop/state.json       compact mission, pending decision, last decision
.hoop/companion.json   live companion heartbeat; safe to delete
```

The visual server watches `state.json` and broadcasts changes over SSE. A decision POST updates `lastDecision`, which the waiting MCP tool observes by `decision_id`. Both files are local, and both paths fail open.

## HTTP API

The local companion exposes:

```text
GET  /api/state
GET  /events
POST /api/intent
POST /api/check
POST /api/decision
POST /api/stance
POST /api/mute
POST /api/reset
```

It binds to loopback by default.

## Host guidance contract

The prompt hook injects a compact instruction with four guarantees:

1. work normally;
2. do not ask for routine approval;
3. call Hoop only for meaningful direction forks;
4. treat Hoop as advisory.

Do not expand this context into a large system prompt. Smallness is part of the product.
