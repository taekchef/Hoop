# Hoop v0.1 validation record

**Validated:** 2026-08-19  
**Runtime:** Node.js 22 in the build environment  
**Runtime dependencies:** none

## Automated checks

The release passes:

```bash
npm test
npm run check
npm run replay
```

Current automated coverage includes:

- English and Chinese intent, constraint, and correction capture;
- aligned, fork, drift, resolved, ignore, and quiet behavior;
- retained project rules;
- project-root selection when the host is running in a nested directory;
- fail-open `Stop` hooks;
- Codex and Claude settings installation, accurate doctor reporting, and uninstall;
- preservation of unrelated existing hooks and MCP servers;
- collision handling when an unrelated MCP server already uses the name `hoop`;
- stdio MCP initialize, six-tool listing, intent capture, direction checking, and decision waiting;
- local HTTP UI, Mini Hoop assets, manifest MIME type, and a complete fork;
- end-to-end cross-process bridge: MCP creates a fork, SSE exposes it in Mini Hoop, HTTP records Stay, and the waiting MCP call receives steering guidance;
- fixture replay for aligned work, English and Chinese Excerpt Notebook forks, heavy-dashboard drift, and thin-adapter alignment.

At release packaging time, all **18 automated tests** and all **5 replay fixtures** passed. A separate install → doctor → uninstall smoke test also preserved pre-existing Codex hooks, Claude permissions, and unrelated MCP servers, and correctly reported all Hoop integrations as removed afterward.

## Visually checked surfaces

The screenshots below are rendered from the actual dependency-free HTML and CSS in this repository at the intended small-window size:

- [`mini-hoop-aligned.png`](mini-hoop-aligned.png)
- [`mini-hoop-fork.png`](mini-hoop-fork.png)
- [`hoop-v0.1-running.png`](hoop-v0.1-running.png) — explanatory playground

The Mini Hoop fork state fits inside a 448 × 760 companion window without requiring a permanent dashboard.

## Integration confidence

The Codex and Claude adapters are validated at three levels:

1. generated configuration preserves pre-existing settings;
2. representative lifecycle JSON produces valid fail-open hook output;
3. the shared MCP server completes a real JSON-RPC exchange.

A live compatibility pass across multiple released host versions is still required. The repository therefore describes these as first-version adapters rather than claiming universal compatibility.
