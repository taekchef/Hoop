# Start here — try Hoop v0.1

Hoop is already runnable. It has no npm dependencies and needs only Node.js 20 or newer.

## 1. See the product first

### macOS

Double-click:

```text
Run Hoop.command
```

### Terminal

```bash
cd /path/to/hoop-v0.1.0
npm run overlay
```

A small local window opens. Click **Try the sample fork**. You will see:

```text
Listening → Aligned → Fork → Stay / Compare / Let it go
```

Nothing is uploaded. The demo state is stored locally in `.hoop/state.json`.

To open the larger explanatory playground instead:

```bash
npm run demo
```

## 2. Attach Hoop to a real project

Use the absolute path to this Hoop folder:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs install codex \
  --project /absolute/path/to/your-project
```

Or for Claude Code:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs install claude \
  --project /absolute/path/to/your-project
```

Then start Mini Hoop against the same project:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs overlay \
  --project /absolute/path/to/your-project
```

Open the original coding agent normally. In Codex CLI, open `/hooks` once and review/trust the new project hooks.

When the agent calls `hoop_check_direction` at a meaningful fork, Mini Hoop receives the pending choice automatically. The agent can call `hoop_await_decision`, wait for your click, and receive the resulting steering text in the same MCP session. If the visual window is closed, the agent simply asks the choice inline instead.

Inspect what was installed:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs doctor \
  --project /absolute/path/to/your-project
```

Remove it cleanly:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs uninstall all \
  --project /absolute/path/to/your-project
```

The installer backs up existing files before changing them and preserves unrelated hooks and MCP servers, including an unrelated server already named `hoop`.

## 3. Use another MCP-compatible coding agent

Generate a portable MCP definition:

```bash
node /absolute/path/to/hoop/bin/hoop.mjs install generic \
  --project /absolute/path/to/your-project
```

Read the generated file:

```text
<your-project>/.hoop/mcp.json
```

Copy that stdio server definition into the host's MCP settings. Native Kimi and Pi packages are not finished yet; the generic MCP path is the current bridge.

## 4. Continue development with another model

Give the model this repository and ask it to read, in order:

1. `AGENTS.md`
2. `docs/SPEC.md`
3. `docs/ARCHITECTURE.md`
4. `docs/PROTOCOL.md`
5. `docs/VALIDATION.md`

Before accepting a change, run:

```bash
npm test
npm run check
npm run replay
```

## Current boundary

This first version is useful for explicit direction conflicts and for testing the interaction. It does not yet independently understand every subtle semantic drift. The host agent must call `hoop_check_direction` at meaningful forks; a later optional analyzer can improve recall without making ordinary events slower.
