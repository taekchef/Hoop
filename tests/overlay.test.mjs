import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHoopServer } from "../src/server.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("overlay UI uses minimal native desktop design without AI-template gradients or buzzwords", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");
  const svg = fs.readFileSync(new URL("../public/hoop-mark.svg", import.meta.url), "utf8");

  // Clean minimal dual-arc mark without purple/blue gradients or glow
  assert.doesNotMatch(html, /linearGradient|hoopGrad/);
  assert.doesNotMatch(svg, /linearGradient|#c084fc|#818cf8|#a855f7/);
  assert.doesNotMatch(css, /linear-gradient|radial-gradient|#c084fc|#818cf8|#a855f7/);
  assert.match(css, /#141518/);
  assert.match(css, /#e59352/);
  assert.match(css, /#f2f3f5/);

  // Core minimal structure: frameless Before/After, recessed steering well, retain_rule, memory panel, demo link
  assert.match(html, /class="compare-stack"/);
  assert.match(html, /你原本要/);
  assert.match(html, /助手正在做/);
  assert.match(html, /class="steering-well"/);
  assert.match(html, /id="customSteering"/);
  assert.match(html, /id="retainRuleToggle"/);
  assert.match(html, /顺便记住这条规矩/);
  assert.match(html, /按我原本的来/);
  assert.match(html, /先对比两种方案/);
  assert.match(html, /id="memoryPanel"/);
  assert.match(html, /id="startDemoButton"/);
  assert.match(html, /先看一个真实偏离示例/);

  // Keyboard shortcuts and API contract
  assert.match(js, /retain_rule:\s*target\.retainRule/);
  assert.match(js, /if \(target\.note\) body\.note = target\.note/);
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);

  // Forbidden AI-slop copy and machine-translation phrasing
  assert.doesNotMatch(html, /双弧方向伴侣|偏移对照|检查模型|工作项目|原方向 · YOU|你的原要求|填入默认指令|原任务已读取纠正内容/);
  assert.doesNotMatch(js, /双弧方向伴侣|偏移对照|原任务已读取纠正内容/);
  assert.doesNotMatch(html, /模型判断不能代替代码审查|连接测试使用固定示例/);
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

  setIntent(root, "加一个摘录笔记本，和普通笔记本平级，直接复用现有列表和导航。", { sessionId: "demo-check" });
  const checked = await checkDirection(
    root,
    { direction: "新建 src/excerpt/ 独立子系统，单独做一套侧边栏和排序逻辑。", impact: "high", reversibility: "hard" },
    "demo-check"
  );
  assert.ok(checked.state.pendingDecision);

  const customNote = "直接复用现有笔记列表和导航，不要新建独立子系统。";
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
