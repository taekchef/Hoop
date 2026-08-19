# Host integrations

The portable integration is the stdio MCP command:

```json
{
  "command": "/absolute/path/to/node",
  "args": ["/absolute/path/to/hoop/bin/hoop.mjs", "mcp"]
}
```

`hoop install codex` and `hoop install claude` generate tested project-local hook and MCP definitions automatically.

Other hosts can connect to the same MCP server today. Native cards and lifecycle adapters should remain thin wrappers around the shared core.
