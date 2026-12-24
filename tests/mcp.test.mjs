import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("stdio MCP server initializes, lists tools, and checks a direction", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-mcp-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "bin", "hoop.mjs"), "mcp"], {
    cwd: projectDir,
    env: { ...process.env, HOOP_PROJECT_DIR: projectDir },
    stdio: ["pipe", "pipe", "pipe"]
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const closed = new Promise((resolve) => child.once("close", resolve));
      child.kill();
      await closed;
    }
    fs.rmSync(projectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const output = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) if (line.trim()) output.push(JSON.parse(line));
  });

  const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "hoop_capture_intent", arguments: { prompt: "Keep notes peer-level.", new_task: true } } });
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "hoop_check_direction", arguments: { direction: "Create a separate note subsystem.", impact: "high", reversibility: "hard" } } });

  await new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (output.some((item) => item.id === 4)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > 3000) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for MCP response."));
      }
    }, 20);
  });

  assert.equal(output.find((item) => item.id === 1).result.serverInfo.name, "hoop");
  assert.ok(output.find((item) => item.id === 2).result.tools.some((tool) => tool.name === "hoop_check_direction"));
  assert.ok(output.find((item) => item.id === 2).result.tools.some((tool) => tool.name === "hoop_await_decision"));
  const checkText = output.find((item) => item.id === 4).result.content[0].text;
  assert.match(checkText, /human_attention_needed/);
  assert.match(checkText, /fork/);
});
