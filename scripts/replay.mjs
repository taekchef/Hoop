#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDirection, getAnalyzerConfig } from "../src/core/analyzer.mjs";
import { fixtureAnalysis, validateFixture } from "../src/core/demo.mjs";
import { assessDirection, recordDecision } from "../src/core/direction.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const project = path.resolve(process.env.HOOP_PROJECT_DIR || process.cwd());
const dryRun = process.argv.includes("--dry-run");
const fixturesDir = path.join(root, "fixtures");
const files = fs.readdirSync(fixturesDir).filter((f) => f.endsWith(".json")).sort();

function runDryRun() {
  let passed = 0;
  for (const file of files) {
    try {
      const fixture = JSON.parse(fs.readFileSync(path.join(fixturesDir, file), "utf8"));
      const validation = validateFixture(fixture, file);
      if (!validation.valid) {
        console.log("未通过 · " + file + " · " + validation.errors.join("; "));
        continue;
      }

      const state = defaultState(project);
      captureIntent(state, fixture.intent, "replay-dry-run", { newTask: true });
      if (!state.mission.raw || !state.mission.summary) {
        console.log("未通过 · " + fixture.name + " · captureIntent 未提取方向");
        continue;
      }

      const impact = fixture.impact || (fixture.expected === "aligned" ? "low" : "high");
      const reversibility = fixture.reversibility || (fixture.expected === "aligned" ? "easy" : "hard");
      const analysis = fixtureAnalysis(fixture);
      const assessed = assessDirection(state, { direction: fixture.direction, why: analysis.reason, impact, reversibility }, analysis);

      if (assessed.result.status !== fixture.expected) {
        console.log("未通过 · " + fixture.name + " · 期望 " + fixture.expected + "，得到 " + assessed.result.status);
        continue;
      }

      if (["fork", "drift"].includes(fixture.expected)) {
        if (!state.pendingDecision?.id || !state.pendingDecision.instructions?.stay || !state.pendingDecision.instructions?.compare) {
          console.log("未通过 · " + fixture.name + " · 未生成完整的待决定卡片");
          continue;
        }
        let decisionsOk = true;
        for (const action of ["stay", "compare", "ignore"]) {
          const clone = structuredClone(state);
          const decided = recordDecision(clone, action, "", { decisionId: clone.pendingDecision.id });
          const validGuidance = action === "ignore" ? decided.result.guidance === "" : Boolean(decided.result.guidance);
          if (!decided.result.ok || clone.status !== "resolved" || clone.pendingDecision !== null || !validGuidance) {
            console.log("未通过 · " + fixture.name + " · recordDecision(" + action + ") 状态转换失败");
            decisionsOk = false;
            break;
          }
        }
        if (!decisionsOk) continue;
      } else if (state.pendingDecision !== null) {
        console.log("未通过 · " + fixture.name + " · aligned 场景不应生成 pendingDecision");
        continue;
      }

      passed++;
      console.log("通过 · " + fixture.name + " · " + assessed.result.status + " (dry-run)");
    } catch (error) {
      console.log("未通过 · " + file + " · " + error.message);
    }
  }
  console.log(passed + "/" + files.length + " 离线示例校验通过。");
  if (!files.length || passed !== files.length) process.exitCode = 1;
}

if (dryRun) {
  runDryRun();
} else {
  const config = await getAnalyzerConfig(project);
  if (config.mode !== "model" || !config.hasApiKey) {
    console.error("语义回放未运行：请先在 Hoop 设置中连接观察模型。没有使用假响应代替模型。");
    process.exitCode = 2;
  } else {
    let passed = 0;
    for (const file of files) {
      const fixture = JSON.parse(fs.readFileSync(path.join(fixturesDir, file), "utf8"));
      const state = defaultState(project);
      captureIntent(state, fixture.intent, "replay", { newTask: true });
      const evidence = [{ id: "human", role: "human", text: fixture.intent }, { id: "assistant", role: "assistant", text: fixture.direction }];
      try {
        const result = await analyzeDirection(project, state, { observed: true, direction: fixture.direction, evidence });
        const expectedAttention = ["fork", "drift"].includes(fixture.expected);
        const pass = result.status === fixture.expected || (expectedAttention && ["fork", "drift"].includes(result.status));
        if (pass) passed++;
        console.log((pass ? "通过" : "未通过") + " · " + fixture.name + " · " + result.status + (!pass ? " · " + (result.error || result.reason || "未给出原因") : ""));
      } catch (error) { console.log("检查失败 · " + fixture.name + " · " + error.message); }
    }
    console.log(passed + "/" + files.length + " 真实模型回放通过。");
    if (passed !== files.length) process.exitCode = 1;
  }
}
