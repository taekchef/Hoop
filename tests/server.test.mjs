import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";

test("HTTP companion serves UI and processes a full fork", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-server-"));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  const { server } = createHoopServer({ projectDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;

  const html = await fetch(base).then((response) => response.text());
  assert.match(html, /Stay in the work/);

  const overlay = await fetch(`${base}/overlay.html`).then((response) => response.text());
  assert.match(overlay, /Mini Hoop direction companion/);
  assert.match(overlay, /Try the sample fork/);

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.match(manifest.headers.get("content-type") || "", /application\/manifest\+json/);

  await fetch(`${base}/api/intent`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prompt: "Keep excerpts peer-level. Do not create separate navigation.",
      newTask: true
    })
  });
  const checked = await fetch(`${base}/api/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      direction: "Create a separate specialized excerpt subsystem with its own navigation.",
      impact: "high",
      reversibility: "hard"
    })
  }).then((response) => response.json());

  assert.equal(checked.result.status, "fork");
  assert.equal(checked.state.pendingDecision !== null, true);
});
