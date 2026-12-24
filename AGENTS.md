# AGENTS.md — Building Hoop without losing Hoop

This repository is the first runnable version of Hoop, a lightweight direction layer for coding agents.

## Product invariant

> Hoop is a compass, not a supervisor.

Every change must preserve these rules:

1. Hoop integrates with the coding agent the user already uses. It does not become a replacement chat application.
2. Hoop stays silent during routine work.
3. Hoop surfaces only meaningful, high-impact, preference-sensitive, or hard-to-reverse direction choices.
4. Hoop suggestions are non-blocking by default.
5. The user's own language is authoritative. Agent interpretations and Hoop hypotheses are secondary.
6. A failed hook, MCP process, analyzer, or visual client must fail open.
7. The core remains host-independent. Codex-, Claude-, Kimi-, and Pi-specific details live in adapters.
8. Do not add dependencies unless they create clear product value that cannot be achieved with the platform.
9. Do not add a permanent dashboard, approval queue, raw chain-of-thought viewer, or per-tool confirmation layer.
10. Do not silently persist full transcripts or source code.

## Current slice

The working path is:

```text
user prompt
  → compact mission
  → agent works normally
  → agent calls hoop_check_direction for a meaningful fork
  → deterministic core returns aligned / fork / drift + decision_id
  → optional Mini Hoop card appears through the local cross-process bridge
  → the agent calls hoop_await_decision while the human chooses stay / compare / ignore
  → the click returns concise steering guidance to the same agent session
  → optional retained rule
```

## Commands

```bash
npm test
npm run check
npm run replay
npm run overlay
node bin/hoop.mjs doctor --project .
```

All tests must pass before handoff.

## File ownership

- `src/core/mission.mjs`: intent and explicit-constraint extraction.
- `src/core/direction.mjs`: advisory comparison and human decision handling.
- `src/core/state.mjs`: stable state shape and timeline.
- `src/core/storage.mjs`: atomic local persistence.
- `src/core/service.mjs`: public core operations and in-process state events.
- `src/core/companion.mjs`: short-lived visual companion heartbeat shared across processes.
- `src/mcp.mjs`: portable MCP transport. Do not place product logic here.
- `src/hooks.mjs`: host lifecycle translation. Must fail open.
- `src/integrations/install.mjs`: reversible file mutation. Preserve existing settings.
- `src/server.mjs`: local UI API, state-file watcher, and SSE bridge.
- `public/`: visual client. It must remain usable without a framework build.
- `macos/HoopCompanion.m`: native macOS Liquid Glass host. It owns window behavior only; product state stays in the shared server.
- `script/build_and_run.sh`: the single build-and-run entrypoint for the native companion.

## Next best tasks

Work in this order unless evidence suggests otherwise:

1. Dogfood the current loop on real Weibei tasks and collect false positives/false negatives as fixtures.
2. Extend the replay set with bilingual and less explicit semantic forks, then track intervention precision.
3. Validate Codex and Claude hook payloads on real installations and tighten compatibility tests.
4. Build a first native Pi adapter because Pi exposes rich extension events and UI.
5. Add a verified Kimi plugin package around the shared MCP server.
6. Add an optional fast semantic analyzer behind an explicit configuration flag.
7. Validate whether Mini Hoop deserves a native macOS menu-bar client after repeated browser-companion dogfooding.

## Semantic analyzer boundary

An independent analyzer is optional. If added:

- it runs only at task start, candidate fork, and completion;
- it receives a compact mission packet, not the full transcript by default;
- it returns structured JSON;
- timeouts become `unknown`, never a blocked host;
- it cannot rewrite the mission without a human-authored correction;
- the deterministic path remains available with no key or network.

## UX boundary

The ring has six states:

```text
dormant → listening → aligned → fork/drift → resolved → aligned
```

The primary card actions remain:

```text
Stay with my direction
Compare both
Ignore
```

Additional controls belong behind an overflow or settings surface. Do not expand the primary card into a form.

## Definition of a good contribution

A good contribution makes Hoop quieter, more accurate, more portable, or easier to try. It should be demonstrable through a fixture or automated test and should not increase ordinary interaction cost.
