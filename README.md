<p align="center">
  <img src="public/hoop-mark.svg" width="92" alt="Hoop mark" />
</p>
<h1 align="center">Hoop</h1>
<p align="center"><strong>A lightweight direction layer for coding agents.</strong></p>
<p align="center">Keep the human's real intention present while the agent works.</p>

<p align="center">
  <code>local-first</code> · <code>dependency-free</code> · <code>MCP</code> · <code>Codex</code> · <code>Claude Code</code>
</p>

![Mini Hoop in a real fork state](docs/mini-hoop-fork.png)

> This is the actual dependency-free Mini Hoop surface, rendered from the files in this repository. The [aligned state](docs/mini-hoop-aligned.png), [full explanatory playground](docs/hoop-v0.1-running.png), and [original visual direction](docs/visual-direction.jpg) are also included.

## What Hoop feels like

Hoop is a compass, not a supervisor.

- It captures a compact version of what the human actually asked for.
- It stays silent through routine reads, edits, searches, and tests.
- Before a consequential fork, the agent can ask Hoop to compare the proposed path with the human direction.
- Hoop shows one small, advisory choice: **Stay**, **Compare**, or **Ignore**.
- It never replaces the coding agent and never blocks completion in v0.1.

The two arcs are the whole product metaphor:

- outer arc — human direction;
- inner arc — agent direction;
- together — aligned;
- separated — a direction worth noticing.

## Try it in 30 seconds

Requirements: Node.js 20 or newer. There are no package dependencies and no API key is required.

After downloading and extracting the source package:

```bash
cd hoop-v0.1.0
npm run overlay
```

No `npm install` is required. Mini Hoop opens locally. Click **Try the sample fork** to watch the complete listening → aligned → fork flow. Press `Ctrl+C` in the terminal to stop it.

The larger explanatory playground is optional:

```bash
npm run demo
```

Once the repository has been published to GitHub, the equivalent clone flow is:

```bash
git clone https://github.com/taekchef/Hoop.git
cd hoop
npm run overlay
```

On macOS, you may also double-click **Run Hoop.command** after extracting the repository. **Explore Hoop.command** opens the larger playground.

You can also drive the same loop from the CLI:

```bash
node bin/hoop.mjs intent \
  "Keep the Excerpt Notebook peer-level. Do not add separate navigation."

node bin/hoop.mjs check \
  --direction "Create a dedicated excerpt subsystem with its own navigation" \
  --impact high \
  --reversibility hard

node bin/hoop.mjs decide stay
```

## Use it with a coding agent

Install the project-local hooks and MCP definitions into another repository:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs install all \
  --project /absolute/path/to/your-project
```

Or install one host at a time:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs install codex --project .
node /absolute/path/to/hoop/bin/hoop.mjs install claude --project .
node /absolute/path/to/hoop/bin/hoop.mjs install generic --project .
```

Then start the optional visual companion for that project:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs overlay --project .
```

Open Codex CLI or Claude Code normally. For Codex, run `/hooks` once and review/trust the newly installed project hooks. Hoop adds:

1. a `UserPromptSubmit` hook that captures intent and injects a very small collaboration instruction;
2. a non-blocking `Stop` hook for a completion glance;
3. a stdio MCP server with six tools, including the visual decision bridge.

The installer creates backups before touching existing host files and can be reversed:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs uninstall all --project .
```

Inspect the integration at any point:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs doctor --project .
```

## MCP tools

| Tool | Purpose |
| --- | --- |
| `hoop_get_state` | Read the compact mission, trajectory, rules, and unresolved decision. |
| `hoop_capture_intent` | Capture a new task or refine the human direction. |
| `hoop_check_direction` | Check a meaningful proposed path against that direction and return a `decision_id` when attention is useful. |
| `hoop_await_decision` | Wait for a click in Mini Hoop and return the resulting steering guidance to the same agent session. |
| `hoop_record_decision` | Record `stay`, `compare`, or `ignore` when the host asks the choice inline. |
| `hoop_finish` | Run an advisory completion glance. |

The host model is explicitly told not to call Hoop for routine implementation details.

## What is real in v0.1

- lightweight Mini Hoop companion plus the full explanatory playground;
- full request → aligned → fork → decision → resolved flow;
- real visual bridge: an MCP fork appears in Mini Hoop, and the click returns guidance to the waiting agent call;
- local `.hoop/state.json` session state;
- explicit English and Chinese constraint extraction;
- deterministic English and Chinese direction-conflict rules;
- retained project rules after a human chooses **Stay**;
- duplicate-concern suppression after **Ignore**;
- CLI, HTTP API, cross-process Server-Sent Events, and stdio MCP transport;
- reversible Codex CLI and Claude Code project installers, tested against existing hook and MCP settings;
- generic MCP config for other compatible agents;
- automated tests for the core, UI server, MCP transport, and installers.

## Honest limits

This is a first usable slice, not a solved semantic-alignment system.

- Direction detection is currently deterministic and deliberately small. It is good for explicit conflicts such as “peer-level” versus “separate subsystem,” but it will miss subtler conceptual drift.
- The host model must cooperate by calling `hoop_check_direction` at a meaningful fork. The hooks themselves do not expose every semantic decision.
- Codex and Claude Code are the two automatic installers tested at the configuration, hook-payload, and MCP-protocol levels. Kimi, Pi, and other agents can use the generic MCP server, but native adapters still need validation.
- The visual surface is a dependency-free local mini window. On macOS it opens in browser app mode when Chrome, Chromium, or Edge is available; otherwise it falls back to the default browser. A fully native menu-bar client remains a later layer.
- Hoop is advisory. It is not a permission system, sandbox, or security boundary.

These constraints are intentional: the goal is to test whether one good intervention improves collaboration before making the product heavier.

## Architecture

```text
Human
  ↕
Existing coding agent
  ↕ hooks + MCP
Thin host integration
  ↕
Hoop core ─── local state
  ↕
Optional visual companion
```

The project has no runtime dependency graph:

```text
bin/hoop.mjs          CLI entry point
src/core/             mission, direction, state, storage
src/hooks.mjs         Codex / Claude lifecycle bridge
src/mcp.mjs           newline-delimited JSON-RPC MCP server
src/server.mjs        local HTTP + SSE companion
src/integrations/     reversible project installers
public/               dependency-free visual client
tests/                Node test suite
fixtures/             replayable product scenarios
```

Read [the architecture note](docs/ARCHITECTURE.md) and [the protocol note](docs/PROTOCOL.md) before extending the core.

## Develop

```bash
npm test
npm run check
npm run overlay
npm run demo
```

No build step is needed. Edit the files and refresh.

Start with [`START_HERE.md`](START_HERE.md) or the [`中文快速开始`](START_HERE.zh-CN.md) when trying the bundle. Other coding agents should begin with [`AGENTS.md`](AGENTS.md). It contains the product invariants, boundaries, and next implementation tasks so Hoop does not accidentally become the heavy approval dashboard it was created to avoid.

To publish a local copy under the default `taekchef/Hoop` name, run `./scripts/publish-github.sh`; see [the publishing note](docs/PUBLISHING.md).

## Project principles

1. **Silence is a feature.** Most work should produce zero Hoop cards.
2. **Direction is not permission.** Do not duplicate the host's approval system.
3. **The human remains authoritative.** Agent output never silently rewrites user intent.
4. **Fail open.** A broken Hoop must not break the coding agent.
5. **Keep the core portable.** Host-specific behavior belongs in thin adapters.
6. **Store decisions, not transcripts.** Local state should remain compact and legible.

## License

MIT
