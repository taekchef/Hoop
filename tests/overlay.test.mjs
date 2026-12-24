import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("overlay UI exposes dual-arc halo, before/after comparison, custom steering, retain_rule, memory panel, and demo entry", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");

  // Dual-arc gradient halo
  assert.match(html, /id="hoopGradHuman"/);
  assert.match(html, /id="hoopGradDrift"/);
  assert.match(css, /@keyframes hoop-orbit-outer/);
  assert.match(css, /@keyframes hoop-drift-pulse/);

  // Before / After drift comparison + custom steering + retain_rule + memory panel + demo entry
  assert.match(html, /class="comparison-grid"/);
  assert.match(html, /id="customSteering"/);
  assert.match(html, /id="retainRuleToggle"/);
  assert.match(html, /id="memoryPanel"/);
  assert.match(html, /id="startDemoButton"/);
  assert.match(js, /retain_rule:\s*target\.retainRule/);
  assert.match(js, /if \(target\.note\) body\.note = target\.note/);

  // Clean copy: verbose legal disclaimer removed
  assert.doesNotMatch(html, /模型判断不能代替代码审查/);
  assert.doesNotMatch(html, /连接测试使用固定示例/);
});

test("decision endpoint persists custom steering note and retained rule into memory", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-overlay-")));
  const { server } = createHoopServer({ projectDir: root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body) => fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  setIntent(root, "将摘录笔记本作为平级笔记本，复用现有导航。", { sessionId: "demo-check" });
  const checked = await checkDirection(
    root,
    { direction: "新建独立摘录子系统与侧边栏导航", impact: "high", reversibility: "hard" },
    "demo-check"
  );
  assert.ok(checked.state.pendingDecision);

  const customNote = "请直接复用现有 Note 模型与导航，不要新建独立子系统。";
  const res = await post("/api/decision", {
    session_id: "demo-check",
    action: "stay",
    decision_id: checked.state.pendingDecision.id,
    note: customNote,
    retain_rule: true
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.result.guidance, customNote);
  assert.equal(payload.state.memory.rules.length, 1);
  assert.equal(payload.state.memory.rules[0].text, customNote);

  const latest = await fetch(base + "/api/state").then((r) => r.json());
  assert.equal(latest.memory.rules.length, 1);
  assert.equal(latest.memory.rules[0].text, customNote);
});
