# Host integrations

Hoop connects to coding agents through a pluggable, zero-dependency host-adapter registry (`src/integrations/registry.mjs`) and a fail-open composite observer (`src/integrations/composite-observer.mjs`).

## Built-in adapters

| Adapter ID | Label | Local Observer | Project Discovery | Installer / Doctor |
| --- | --- | --- | --- | --- |
| `codex` | Codex | `~/.codex/sessions` (`codex-local`) | Yes | `.codex/hooks.json`, `.codex/config.toml` |
| `claude` | Claude Code | `~/.claude/projects` (`claude-local`) | Yes | `.claude/settings.json`, `.mcp.json` |
| `generic` | Generic MCP | None (MCP-only) | No | `.hoop/mcp.json` (copyable stdio config) |

The portable MCP command for any MCP-compatible host is:

```json
{
  "name": "hoop",
  "transport": "stdio",
  "command": "/absolute/path/to/node",
  "args": ["/absolute/path/to/hoop/bin/hoop.mjs", "mcp", "--project", "/absolute/path/to/project"]
}
```

`hoop install codex`, `hoop install claude`, and `hoop install generic` (or the **Host Connections** panel in Mini Hoop) generate tested project-local hook and MCP definitions automatically.

## Host adapter interface

Future adapters (such as Kimi or Pi) can register with `registerAdapter(adapter)` from `src/integrations/registry.mjs` without modifying `src/server.mjs`:

```js
import { registerAdapter } from "../src/integrations/registry.mjs";

registerAdapter({
  id: "pi",
  label: "Pi",
  capabilities: {
    localObserver: false,      // true if the adapter tails local transcripts
    projectDiscovery: false,   // true if discoverProjects() returns recent workspaces
    hooks: false,              // true if project hooks are installed
    mcp: true,                 // true if MCP config is supported
    observationSources: [],    // e.g. ["pi-local"] when localObserver is true
    steering: "mcp"            // "manual" or "mcp"
  },
  async discoverProjects(options) {
    return [];
  },
  createObserver(projectDir, options) {
    return null; // Return { scan, recheck, status, setEnabled, close } when localObserver is true
  },
  install(projectDir) {
    return [];
  },
  uninstall(projectDir) {
    return [];
  },
  doctor(projectDir) {
    return { mcp: false };
  }
});
```

### Guardrails for new adapters

1. **Public messages only**: local observers must read only public `user` and `assistant` messages and must never forward internal reasoning, tool arguments, tool outputs, or source files to the analyzer.
2. **Fail open**: errors in project discovery, log watching, or parsing must be isolated per adapter so one host never breaks other adapters or MCP handling.
3. **Shared core**: adapters must remain thin wrappers around `src/core/` and `.hoop/sessions/*.json` state files.
