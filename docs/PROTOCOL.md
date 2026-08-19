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

The server writes protocol messages to stdout and diagnostics to stderr.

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
