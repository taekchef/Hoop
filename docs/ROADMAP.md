# Roadmap

## Current: v0.1 usable slice

- dependency-free browser companion;
- deterministic direction core;
- local state and retained rules;
- stdio MCP server;
- Codex CLI and Claude Code installers;
- generic MCP definition;
- tests and replay fixtures.

## Next: evidence before surface area

1. Run at least 30 real coding sessions.
2. Mark every expected intervention, false positive, false negative, and ignored card.
3. Turn each useful case into a fixture.
4. Measure visible cards per task and repeated corrections avoided.

A healthy early target is fewer than one visible card per substantial task.

## Native adapters

- Validate Codex CLI hook behavior across current releases.
- Validate Claude Code terminal and desktop behavior.
- Create a Pi extension with native terminal UI.
- Package a Kimi plugin using the shared MCP server.

## Optional semantic analyzer

Add only after deterministic fixtures expose a clear ceiling.

Requirements:

- small structured input;
- explicit local/remote mode;
- strict timeout;
- structured output;
- no continuous model call;
- fail-open behavior;
- fixture-based evaluation.

## Native visual layer

A later macOS client may provide:

- menu-bar ring;
- click-through transparent overlay;
- compact direction card;
- local Unix-socket transport.

It must remain optional. The coding agent remains the primary workspace.

## Completed after the initial prototype

- Mini Hoop compact companion with aligned, listening, fork, drift, and resolved geometry.
- macOS browser app-mode launcher with default-browser fallback.
- Keyboard decision actions (`1`, `2`, `3`) and collapsible local context.
