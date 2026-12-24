#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDirection, getAnalyzerConfig } from "../src/core/analyzer.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const project = path.resolve(process.env.HOOP_PROJECT_DIR || process.cwd());
const config = await getAnalyzerConfig(project);
if (config.mode !== "model" || !config.hasApiKey) {
  console.error("语义回放未运行：请先在 Hoop 设置中连接观察模型。没有使用假响应代替模型。");
  process.exitCode = 2;
} else {
  const files = fs.readdirSync(path.join(root, "fixtures")).filter((f) => f.endsWith(".json")).sort();
  let passed = 0;
  for (const file of files) {
    const fixture = JSON.parse(fs.readFileSync(path.join(root, "fixtures", file), "utf8"));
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
