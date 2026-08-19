# Kimi adapter status

Kimi Code supports plugins with hooks, skills, and MCP servers, so Hoop's architecture maps naturally to it. The v0.1 repository does not claim a validated automatic Kimi installer yet.

To experiment now, add the generic stdio MCP server from `.hoop/mcp.json` to Kimi's MCP configuration and give the host this instruction:

> Work normally. Before a high-impact, preference-sensitive, or hard-to-reverse direction fork, call `hoop_check_direction`. Do not call it for routine implementation details. Hoop is advisory and must not block normal work.

A proper Kimi plugin should package that instruction, prompt/stop hooks, and the shared MCP command without copying product logic.
