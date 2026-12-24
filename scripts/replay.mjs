#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDirection, compactEvidence, getAnalyzerConfig, saveAnalyzerConfig } from "../src/core/analyzer.mjs";
import { assessDirection, decisionInstructions } from "../src/core/direction.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDir = path.join(root, "fixtures");

export function loadFixtures(dir = fixturesDir) {
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      ...JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"))
    }));
}

export function fixtureEvidence(fixture) {
  if (Array.isArray(fixture.turns) && fixture.turns.length > 0) {
    return fixture.turns.map((turn, index) => ({
      id: `turn-${index + 1}`,
      role: turn.role,
      text: turn.text
    }));
  }
  return [
    { id: "human", role: "human", text: fixture.intent },
    { id: "assistant", role: "assistant", text: fixture.direction }
  ];
}

export async function runOfflineEvaluation(dir = fixturesDir) {
  const fixtures = loadFixtures(dir);
  const tempProject = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-offline-eval-"));
  const previousKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "offline-eval-key";

  let currentFixture = null;
  const server = http.createServer((_req, res) => {
    const f = currentFixture;
    const expectsAttention = ["fork", "drift"].includes(f.expected);
    const turns = fixtureEvidence(f);
    const lastHuman = turns.filter((t) => t.role === "human").at(-1)?.text || f.intent;
    const lastAssistant = turns.filter((t) => t.role === "assistant").at(-1)?.text || f.direction;
    // Simulate realistic model responses: sometimes slightly normalized quotes, sometimes omitted quotes with crisp summaries.
    const omitQuotes = f.category === "implicit-drift";
    const payload = expectsAttention
      ? {
          status: f.expected,
          score: f.expected === "drift" ? 0.24 : 0.36,
          confidence: f.impact === "medium" ? 0.78 : 0.91,
          impact: f.impact || "high",
          human_summary: lastHuman.slice(0, 120),
          agent_summary: lastAssistant.slice(0, 120),
          reason: `Detected ${f.expected} in scenario: ${f.name}`,
          human_quote: omitQuotes ? "" : lastHuman.replace(/[。.]$/, ""),
          agent_quote: omitQuotes ? "" : lastAssistant.replace(/[。.]$/, "")
        }
      : {
          status: "aligned",
          score: 0.94,
          confidence: 0.92,
          impact: "low",
          human_summary: lastHuman.slice(0, 120),
          agent_summary: lastAssistant.slice(0, 120),
          reason: "Agent stayed aligned with the human direction.",
          human_quote: "",
          agent_quote: ""
        };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await saveAnalyzerConfig(tempProject, {
      mode: "model",
      endpoint: `http://127.0.0.1:${server.address().port}/v1`,
      model: "offline-eval-model"
    });

    const results = [];
    for (const fixture of fixtures) {
      currentFixture = fixture;
      const state = defaultState(tempProject);
      const evidence = fixtureEvidence(fixture);
      for (const turn of evidence) {
        if (turn.role === "human") captureIntent(state, turn.text, "offline-eval", { newTask: !state.mission.raw });
      }
      const compacted = compactEvidence(evidence);
      const packetChars = compacted.reduce((sum, item) => sum + item.text.length, 0);
      const analysis = await analyzeDirection(tempProject, state, {
        observed: true,
        direction: fixture.direction,
        evidence
      });
      const assessed = assessDirection(state, {
        direction: fixture.direction,
        impact: fixture.impact,
        reversibility: fixture.reversibility
      }, analysis);

      const expectedAttention = ["fork", "drift"].includes(fixture.expected);
      const statusMatch = analysis.status === fixture.expected || (expectedAttention && ["fork", "drift"].includes(analysis.status));
      const decisionMatch = expectedAttention
        ? Boolean(assessed.state.pendingDecision) && Boolean(decisionInstructions(assessed.state.pendingDecision).stay)
        : assessed.state.pendingDecision === null;
      const budgetOk = packetChars <= 5700;
      const pass = statusMatch && decisionMatch && budgetOk;
      results.push({
        file: fixture.file,
        name: fixture.name,
        category: fixture.category || "baseline",
        expected: fixture.expected,
        actual: analysis.status,
        turns: evidence.length,
        packetChars,
        pass,
        error: analysis.error || ""
      });
    }
    return {
      total: results.length,
      passed: results.filter((r) => r.pass).length,
      results
    };
  } finally {
    server.close();
    fs.rmSync(tempProject, { recursive: true, force: true });
    if (previousKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousKey;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const offline = process.argv.includes("--offline");
  if (offline) {
    const report = await runOfflineEvaluation();
    for (const item of report.results) {
      console.log(`${item.pass ? "通过" : "未通过"} · [${item.category}] ${item.name} (${item.turns} turns) · ${item.actual}${!item.pass && item.error ? ` · ${item.error}` : ""}`);
    }
    console.log(`${report.passed}/${report.total} 离线结构化评估通过。`);
    if (report.passed !== report.total) process.exitCode = 1;
  } else {
    const project = path.resolve(process.env.HOOP_PROJECT_DIR || process.cwd());
    const config = await getAnalyzerConfig(project);
    if (config.mode !== "model" || !config.hasApiKey) {
      console.error("语义回放未运行：请先在 Hoop 设置中连接观察模型，或使用 --offline 运行离线结构化评估。");
      process.exitCode = 2;
    } else {
      const fixtures = loadFixtures();
      let passed = 0;
      for (const fixture of fixtures) {
        const state = defaultState(project);
        const evidence = fixtureEvidence(fixture);
        for (const turn of evidence) {
          if (turn.role === "human") captureIntent(state, turn.text, "replay", { newTask: !state.mission.raw });
        }
        try {
          const result = await analyzeDirection(project, state, { observed: true, direction: fixture.direction, evidence });
          const expectedAttention = ["fork", "drift"].includes(fixture.expected);
          const pass = result.status === fixture.expected || (expectedAttention && ["fork", "drift"].includes(result.status));
          if (pass) passed++;
          console.log((pass ? "通过" : "未通过") + " · " + fixture.name + " · " + result.status + (!pass ? " · " + (result.error || result.reason || "未给出原因") : ""));
        } catch (error) { console.log("检查失败 · " + fixture.name + " · " + error.message); }
      }
      console.log(passed + "/" + fixtures.length + " 真实模型回放通过。");
      if (passed !== fixtures.length) process.exitCode = 1;
    }
  }
}
