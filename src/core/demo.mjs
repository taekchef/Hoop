import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureIntent } from "./mission.mjs";
import { assessDirection, recordDecision } from "./direction.mjs";
import { defaultState } from "./state.mjs";
import { loadState, saveState } from "./storage.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = path.resolve(__dirname, "../../fixtures");

export const DEMO_FIXTURE_FILES = [
  "aligned-refactor.json",
  "excerpt-notebook-zh.json",
  "hoop-heavy-dashboard.json",
  "excerpt-notebook.json"
];

const VALID_EXPECTED = new Set(["aligned", "fork", "drift"]);
const VALID_IMPACT = new Set(["low", "medium", "high"]);
const VALID_REVERSIBILITY = new Set(["easy", "moderate", "hard"]);

export function validateFixture(fixture, fileName = "fixture") {
  const errors = [];
  if (!fixture || typeof fixture !== "object" || Array.isArray(fixture)) {
    return { valid: false, errors: [`${fileName}: fixture must be a JSON object`] };
  }
  for (const field of ["name", "intent", "direction", "expected"]) {
    if (typeof fixture[field] !== "string" || !fixture[field].trim()) {
      errors.push(`${fileName}: missing or empty required field "${field}"`);
    }
  }
  if (typeof fixture.expected === "string" && !VALID_EXPECTED.has(fixture.expected)) {
    errors.push(`${fileName}: invalid expected "${fixture.expected}" (must be aligned|fork|drift)`);
  }
  if (fixture.impact !== undefined && !VALID_IMPACT.has(fixture.impact)) {
    errors.push(`${fileName}: invalid impact "${fixture.impact}" (must be low|medium|high)`);
  }
  if (fixture.reversibility !== undefined && !VALID_REVERSIBILITY.has(fixture.reversibility)) {
    errors.push(`${fileName}: invalid reversibility "${fixture.reversibility}" (must be easy|moderate|hard)`);
  }
  return { valid: errors.length === 0, errors };
}

export function fixtureAnalysis(fixture) {
  const isConflict = fixture.expected === "fork" || fixture.expected === "drift";
  const useZh = /[\u3400-\u9fff]/.test(`${fixture.name} ${fixture.intent} ${fixture.direction}`);
  const reason = isConflict
    ? (useZh
      ? `演示示例「${fixture.name}」：助手方案与用户明确要求存在冲突。`
      : `Demo fixture "${fixture.name}": proposed direction conflicts with explicit user intent.`)
    : (useZh
      ? `演示示例「${fixture.name}」：助手方案符合用户要求。`
      : `Demo fixture "${fixture.name}": proposed direction stays aligned with user intent.`);
  return {
    source: "demo-fixture",
    status: fixture.expected,
    score: isConflict ? 0.35 : 0.94,
    confidence: 0.95,
    humanSummary: fixture.intent,
    agentSummary: fixture.direction,
    reason,
    evidence: [
      { id: "demo-human", role: "human", text: fixture.intent },
      { id: "demo-assistant", role: "assistant", text: fixture.direction }
    ]
  };
}

export function loadDemoFixtures(fixturesDir = FIXTURES_DIR, fileList = DEMO_FIXTURE_FILES) {
  return fileList.map((file) => {
    const fullPath = path.join(fixturesDir, file);
    const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    const check = validateFixture(parsed, file);
    if (!check.valid) throw new Error(check.errors.join("; "));
    return { file, ...parsed };
  });
}

export function createDemoController(options = {}) {
  const fixturesDir = options.fixturesDir || FIXTURES_DIR;
  const fixtures = loadDemoFixtures(fixturesDir, options.fixtureFiles || DEMO_FIXTURE_FILES);
  const sessionId = "demo-session";
  let active = false;
  let demoDir = "";
  let stepIndex = 0;

  function ensureDemoDir() {
    if (!demoDir || !fs.existsSync(demoDir)) {
      demoDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hoop-demo-")));
    }
    return demoDir;
  }

  function applyFixture(index) {
    const dir = ensureDemoDir();
    const normalized = ((index % fixtures.length) + fixtures.length) % fixtures.length;
    stepIndex = normalized;
    const fixture = fixtures[stepIndex];
    const state = defaultState(dir);
    state.session.id = sessionId;
    state.session.host = "codex";
    state.session.title = fixture.name;
    state.observation.source = "demo-fixture";
    state.observation.activity = "idle";
    state.observation.lastEventAt = new Date().toISOString();

    captureIntent(state, fixture.intent, "demo-fixture", { newTask: true, sessionId, host: "codex" });
    state.session.title = fixture.name;
    state.observation.source = "demo-fixture";
    state.observation.activity = "idle";
    state.observation.lastEventAt = new Date().toISOString();

    const analysis = fixtureAnalysis(fixture);
    const impact = fixture.impact || (fixture.expected === "aligned" ? "low" : "high");
    const reversibility = fixture.reversibility || (fixture.expected === "aligned" ? "easy" : "hard");
    assessDirection(state, {
      direction: fixture.direction,
      why: analysis.reason,
      impact,
      reversibility
    }, analysis);

    const saved = saveState(state, dir, sessionId);
    return { state: saved, fixture };
  }

  function status() {
    const current = active ? fixtures[stepIndex] : null;
    return {
      active,
      stepIndex: active ? stepIndex : -1,
      totalSteps: fixtures.length,
      fixture: current ? { file: current.file, name: current.name, expected: current.expected } : null,
      hasNextStep: active && fixtures.length > 1
    };
  }

  function start(startOptions = {}) {
    active = true;
    const requestedStep = Number.isInteger(startOptions.step) ? startOptions.step : 0;
    const { state } = applyFixture(requestedStep);
    return { demo: status(), state };
  }

  function step(stepOptions = {}) {
    if (!active) throw new Error("离线演示尚未启动，请先开始演示。");
    const nextIndex = Number.isInteger(stepOptions.step) ? stepOptions.step : stepIndex + 1;
    const { state } = applyFixture(nextIndex);
    return { demo: status(), state };
  }

  function decide(action, note = "", decisionOptions = {}) {
    if (!active || !demoDir) throw new Error("离线演示尚未启动。");
    const current = loadState(demoDir, sessionId);
    const decided = recordDecision(current, action, note, decisionOptions);
    const saved = saveState(decided.state, demoDir, sessionId);
    return { state: saved, result: decided.result };
  }

  function getState() {
    if (!active || !demoDir) return null;
    return loadState(demoDir, sessionId);
  }

  function exit() {
    const dirToRemove = demoDir;
    active = false;
    demoDir = "";
    stepIndex = 0;
    if (dirToRemove) {
      fs.rmSync(dirToRemove, { recursive: true, force: true });
    }
    return { demo: status() };
  }

  return {
    start,
    step,
    decide,
    exit,
    status,
    getState,
    isActive: () => active,
    getDemoDir: () => demoDir,
    sessionId
  };
}
