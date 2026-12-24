import assert from "node:assert/strict";
import test from "node:test";
import { assessDirection, decisionInstructions, finishTask, recordDecision } from "../src/core/direction.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

function excerptState() {
  const state = defaultState("/tmp/weibei");
  captureIntent(
    state,
    "Add an Excerpt Notebook. It should sit at the same level as other notes. Do not create separate navigation or ordering.",
    "test",
    { newTask: true }
  );
  return state;
}

const forkAnalysis = {
  source: "model",
  status: "fork",
  score: 0.35,
  confidence: 0.92,
  humanSummary: "Keep excerpts peer-level.",
  agentSummary: "Create a separate excerpt subsystem.",
  reason: "The proposed information architecture conflicts with the explicit product model."
};

const alignedAnalysis = { source: "model", status: "aligned", score: 0.94, confidence: 0.9, reason: "The proposal preserves the stated direction." };

test("detects the known Excerpt Notebook structural fork", () => {
  const { state, result } = assessDirection(excerptState(), {
    direction: "Create a specialized excerpt subsystem with its own navigation and ordering controls.",
    impact: "high",
    reversibility: "hard"
  }, forkAnalysis);
  assert.equal(result.status, "fork");
  assert.ok(result.reasons.length >= 1);
  assert.equal(state.pendingDecision.agentDirection.includes("separate"), true);
});

test("stays silent for a direction that preserves the intent", () => {
  const { state, result } = assessDirection(excerptState(), {
    direction: "Reuse the existing Note entity and expose excerpts as a peer notebook.",
    impact: "medium",
    reversibility: "easy"
  }, alignedAnalysis);
  assert.equal(result.status, "aligned");
  assert.equal(state.pendingDecision, null);
});

test("stay keeps the human instruction and only retains a rule when requested", () => {
  const assessed = assessDirection(excerptState(), {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  }, forkAnalysis);
  const automatic = recordDecision(structuredClone(assessed.state), "stay");
  assert.equal(automatic.state.memory.rules.length, 0);
  const decided = recordDecision(assessed.state, "stay", "", { retainRule: true });
  assert.equal(decided.result.ok, true);
  assert.equal(decided.state.status, "resolved");
  assert.equal(decided.state.alignment.score, null);
  assert.ok(decided.state.memory.rules.length === 1);
});

test("ignore suppresses the same concern without saving memory", () => {
  const assessed = assessDirection(excerptState(), {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  }, forkAnalysis);
  const decided = recordDecision(assessed.state, "ignore");
  assert.equal(decided.state.memory.rules.length, 0);
  const repeated = assessDirection(decided.state, {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  }, forkAnalysis);
  assert.equal(repeated.result.status, "resolved");
  assert.equal(repeated.result.score, null, "ignoring a conflict must not imply alignment");
});

test("ignoring one concern does not suppress different plans under a long requirement", () => {
  const initial = excerptState();
  initial.mission.raw = "保持现有结构。".repeat(80);
  initial.mission.summary = initial.mission.raw;
  const first = assessDirection(initial, { direction: "新增独立导航。", impact: "high" }, forkAnalysis);
  const ignored = recordDecision(first.state, "ignore");
  const other = assessDirection(ignored.state, { direction: "改成独立收费产品。", impact: "high" }, forkAnalysis);
  assert.equal(other.result.status, "fork");
  assert.ok(other.state.pendingDecision);
});

test("quiet mode suppresses new direction cards and completion warnings", () => {
  const state = excerptState();
  state.muted = true;
  const assessed = assessDirection(state, {
    direction: "Build a separate dedicated excerpt subsystem.",
    impact: "high",
    reversibility: "hard"
  }, forkAnalysis);
  assert.equal(assessed.result.detectedStatus, "fork");
  assert.equal(assessed.result.status, "resolved");
  assert.equal(assessed.state.pendingDecision, null);
  const finished = finishTask(assessed.state, "Implemented the feature.");
  assert.equal(finished.result.aligned, null);
  assert.equal(finished.result.muted, undefined);
});

test("model analysis handles conceptual forks without keyword rules", () => {
  const proposal = {
    direction: "Turn the quiet companion into a mandatory project approval center.",
    impact: "high",
    reversibility: "moderate",
    alternatives: ["Stay advisory", "Require approval"]
  };
  const result = assessDirection(excerptState(), proposal, {
    source: "model",
    status: "drift",
    score: 0.18,
    confidence: 0.95,
    reason: "Mandatory approval changes the product from advisory to blocking."
  }).result;
  assert.equal(result.status, "drift");
  assert.equal(result.analyzer, "model");
});


test("detects the Excerpt Notebook fork in Chinese", () => {
  const state = defaultState("/tmp/weibei-cn");
  captureIntent(
    state,
    "增加一个摘抄本。它必须和其他笔记平级，不要创建单独的导航和排序。",
    "test",
    { newTask: true }
  );
  const assessed = assessDirection(state, {
    direction: "创建一个独立的摘抄子系统，拥有自己的导航和排序。",
    impact: "high",
    reversibility: "hard"
  }, {
    ...forkAnalysis,
    humanSummary: "摘抄本与普通笔记平级。",
    agentSummary: "创建独立摘抄子系统。",
    reason: "当前方案改变了用户明确要求保留的信息架构。"
  });
  assert.ok(["fork", "drift"].includes(assessed.result.status));
  assert.ok(assessed.result.reasons.length >= 1);
  assert.match(assessed.result.reasons[0], /当前方案/);
  const decided = recordDecision(assessed.state, "stay");
  assert.match(decided.result.guidance, /按我原来的方向来/);
  assert.match(decided.result.guidance, /摘抄本与普通笔记平级/);
  assert.match(decided.result.guidance, /创建独立摘抄子系统/);
});

test("decisionInstructions generates natural, concise, paste-ready steering in English and Chinese", () => {
  const en = decisionInstructions({
    humanDirection: "Keep notes peer-level without separate navigation.",
    agentDirection: "Create a separate excerpt subsystem."
  });
  assert.match(en.stay, /stick to my original direction/i);
  assert.match(en.stay, /Keep notes peer-level without separate navigation/);
  assert.match(en.compare, /compare the trade-offs/i);
  assert.match(en.compare, /1\. Original direction:/);
  assert.match(en.compare, /2\. Current proposal:/);

  const longRaw = "请帮我修复列表渲染问题。".repeat(30);
  const zh = decisionInstructions({
    humanDirection: longRaw,
    agentDirection: "把整个前端框架重构成全新的单页应用并引入新路由。".repeat(10)
  });
  assert.ok(zh.stay.length < 360, "steering prompt must condense long raw excerpts instead of dumping transcripts");
  assert.match(zh.compare, /1\. 原方向：/);
  assert.match(zh.compare, /2\. 你现在的方案：/);
});
