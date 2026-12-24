import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startServer } from "../src/server.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createMcpClient(projectDir) {
  const child = spawn(process.execPath, [path.join(repoRoot, "bin", "hoop.mjs"), "mcp", "--project", projectDir], {
    cwd: projectDir,
    stdio: ["pipe", "pipe", "pipe"]
  });
  const messages = [];
  const waiters = new Map();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      messages.push(message);
      const waiter = waiters.get(message.id);
      if (waiter) {
        waiters.delete(message.id);
        waiter.resolve(message);
      }
    }
  });

  return {
    child,
    send(value) { child.stdin.write(`${JSON.stringify(value)}\n`); },
    waitFor(id, timeout = 3000) {
      const found = messages.find((message) => message.id === id);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(id);
          reject(new Error(`Timed out waiting for MCP response ${id}`));
        }, timeout);
        waiters.set(id, {
          resolve(message) {
            clearTimeout(timer);
            resolve(message);
          }
        });
      });
    }
  };
}

async function nextSseState(reader, predicate, timeout = 3000) {
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timed out waiting for SSE state")), remaining))
    ]);
    if (next.done) throw new Error("SSE stream closed");
    buffer += decoder.decode(next.value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    for (const event of events) {
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      if (!data) continue;
      const state = JSON.parse(data.slice(6));
      if (predicate(state)) return state;
    }
  }
  throw new Error("Timed out waiting for matching SSE state");
}

test("MCP fork appears in Mini Hoop and the visual decision returns to the waiting agent", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-bridge-"));
  const started = await startServer({ projectDir, port: 0, host: "127.0.0.1", surface: "overlay" });

  const stream = await fetch(`${started.url}/events`);
  const reader = stream.body.getReader();
  await nextSseState(reader, () => true);

  const mcp = createMcpClient(projectDir);
  t.after(async () => {
    mcp.child.kill();
    await reader.cancel().catch(() => {});
    started.server.closeAllConnections?.();
    if (started.server.listening) {
      await new Promise((resolve) => started.server.close(resolve));
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
  });
  mcp.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bridge-test", version: "1" } } });
  await mcp.waitFor(1);
  mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "hoop_capture_intent", arguments: { prompt: "Keep excerpts peer-level. Do not add separate navigation.", new_task: true } } });
  await mcp.waitFor(2);
  mcp.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "hoop_check_direction", arguments: { direction: "Create a separate excerpt subsystem with its own navigation.", impact: "high", reversibility: "hard" } } });

  const checked = await mcp.waitFor(3);
  const checkPayload = JSON.parse(checked.result.content[0].text);
  assert.equal(checkPayload.visual_companion_available, true);
  assert.equal(checkPayload.human_attention_needed, true);
  assert.ok(checkPayload.decision_id);

  const forkState = await nextSseState(reader, (state) => state.pendingDecision?.id === checkPayload.decision_id);
  assert.equal(forkState.status, "fork");

  mcp.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "hoop_await_decision", arguments: { decision_id: checkPayload.decision_id, timeout_seconds: 3 } } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await fetch(`${started.url}/api/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "stay" })
  });

  const waited = await mcp.waitFor(4, 4000);
  const decision = JSON.parse(waited.result.content[0].text);
  assert.equal(decision.ok, true);
  assert.equal(decision.action, "stay");
  assert.match(decision.guidance, /Follow my original request/);
  assert.match(decision.guidance, /Do not proceed with this approach/);
});

test("hoop_await_decision handles immediate resolution, superseded decisions, and clean timeout", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-bridge-edge-"));
  const mcp = createMcpClient(projectDir);
  t.after(() => {
    mcp.child.kill();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  mcp.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bridge-edge", version: "1" } } });
  await mcp.waitFor(1);
  mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "hoop_capture_intent", arguments: { prompt: "Keep it simple.", new_task: true, session_id: "edge-1" } } });
  await mcp.waitFor(2);

  // 1. Immediate resolution (decision recorded before await)
  mcp.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "hoop_check_direction", arguments: { direction: "Add complex subsystem", impact: "high", reversibility: "hard", session_id: "edge-1" } } });
  const firstCheck = JSON.parse((await mcp.waitFor(3)).result.content[0].text);
  mcp.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "hoop_record_decision", arguments: { action: "stay", decision_id: firstCheck.decision_id, session_id: "edge-1" } } });
  await mcp.waitFor(4);
  mcp.send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "hoop_await_decision", arguments: { decision_id: firstCheck.decision_id, timeout_seconds: 5, session_id: "edge-1" } } });
  const immediate = JSON.parse((await mcp.waitFor(5, 2000)).result.content[0].text);
  assert.equal(immediate.ok, true);
  assert.equal(immediate.status, "decided");
  assert.equal(immediate.action, "stay");

  // 2. Clean timeout
  mcp.send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "hoop_check_direction", arguments: { direction: "Rewrite database", impact: "high", reversibility: "hard", session_id: "edge-1" } } });
  const secondCheck = JSON.parse((await mcp.waitFor(6)).result.content[0].text);
  mcp.send({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "hoop_await_decision", arguments: { decision_id: secondCheck.decision_id, timeout_seconds: 1, session_id: "edge-1" } } });
  const timedOut = JSON.parse((await mcp.waitFor(7, 3000)).result.content[0].text);
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.status, "timeout");

  // 3. Superseded decision (awaiting an older decision_id while a newer pendingDecision exists)
  mcp.send({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "hoop_await_decision", arguments: { decision_id: "decision_old_stale", timeout_seconds: 2, session_id: "edge-1" } } });
  const superseded = JSON.parse((await mcp.waitFor(8, 2000)).result.content[0].text);
  assert.equal(superseded.ok, false);
  assert.equal(superseded.status, "superseded");
});
