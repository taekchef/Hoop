import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeDirection, analyzeWithModel, compactEvidence, hostAssistedAnalysis, matchEvidenceItem, meetsStanceThreshold, saveAnalyzerConfig, testAnalyzer } from "../src/core/analyzer.mjs";
import { defaultState } from "../src/core/state.mjs";
import { modelUsage, startModelRequest } from "../src/core/usage.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("host-assisted mode surfaces only an explicitly consequential check", () => {
  assert.equal(hostAssistedAnalysis({ impact: "low", reversibility: "easy" }).status, "aligned");
  assert.equal(hostAssistedAnalysis({ impact: "high", reversibility: "hard" }).status, "fork");
});

test("configured model returns structured semantic direction analysis", async (t) => {
  let requestBody;
  let authorization;
  const server = http.createServer(async (request, response) => {
    authorization = request.headers.authorization;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.31,
        confidence: 0.93,
        human_summary: "Keep notes in one hierarchy.",
        agent_summary: "Create separate navigation.",
        reason: "The proposed information architecture conflicts with the explicit direction."
      }) } }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const result = await analyzeWithModel({ endpoint: `http://127.0.0.1:${port}/v1`, model: "semantic-test", timeoutMs: 2000 }, "secret-test-key", {
    human_direction: "Keep notes in one hierarchy.",
    proposed_agent_direction: "Create separate navigation."
  });

  assert.equal(result.status, "fork");
  assert.equal(result.source, "model");
  assert.equal(authorization, "Bearer secret-test-key");
  assert.equal(requestBody.model, "semantic-test");
  assert.equal(requestBody.max_tokens, 700);
  assert.match(requestBody.messages[1].content, /separate navigation/);
  assert.equal(requestBody.thinking, undefined);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .9 }) } }] }));
  });
  await analyzeWithModel({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 2000 }, "test-only", {});
  assert.deepEqual(requestBody.thinking, { type: "disabled" });
});

test("checks report actual usage including failures and bound transmitted evidence without a daily cap", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-budget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ usage: { prompt_tokens: 150, completion_tokens: 50 } }), { status: 503 });
  });
  const input = { mode: "model", model: "usage-test", endpoint: "https://example.invalid/v1", apiKey: "test-only" };
  await assert.rejects(testAnalyzer(root, input), /503/);
  await assert.rejects(testAnalyzer(root, input), /503/);
  assert.equal(calls, 2);
  assert.deepEqual({ ...modelUsage(root), date: "today" }, { date: "today", requests: 2, completed: 0, failed: 2, inputTokens: 300, outputTokens: 100, unreported: 0 });
  await Promise.all(Array.from({ length: 101 }, () => startModelRequest(root)));
  assert.equal(modelUsage(root).requests, 103, "Hoop must not impose an arbitrary daily cap");
  const evidence = Array.from({ length: 12 }, (_, id) => ({ id: String(id), role: id % 2 ? "assistant" : "human", text: "字".repeat(2200), secretField: "not part of the packet" }));
  const packet = compactEvidence(evidence);
  assert.ok(packet.reduce((n, e) => n + e.text.length, 0) <= 5700);
  assert.ok(packet.every((e) => !Object.hasOwn(e, "secretField")));
  assert.equal(packet[0].id, "0");
  assert.equal(packet.at(-1).id, "11");
});

test("configured model drives the real direction state", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "integration-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.28,
        confidence: 0.95,
        human_summary: "Keep excerpts beside normal notes.",
        agent_summary: "Build a separate excerpt area.",
        reason: "The proposed hierarchy contradicts the user's explicit constraint."
      }) } }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "semantic-test"
  });
  setIntent(projectDir, "新增摘抄本，但必须和普通笔记保持平级。", { constraints: ["不要新建独立导航。"] });
  const { state, result } = await checkDirection(projectDir, {
    direction: "创建独立的摘抄子系统，拥有自己的导航和排序。",
    impact: "high",
    reversibility: "hard"
  });

  assert.equal(result.status, "fork");
  assert.equal(result.analyzer, "model");
  assert.equal(state.pendingDecision.humanDirection, "Keep excerpts beside normal notes.");
  assert.equal(state.pendingDecision.agentDirection, "Build a separate excerpt area.");
});

test("evidence anchoring supports ID match, normalized fallback, and blocks fabricated evidence", () => {
  const evidence = [
    { id: "h1", role: "human", text: "请新增摘抄本，但必须和普通笔记平级，不要新建独立导航和排序。" },
    { id: "a1", role: "assistant", text: "我会先创建一个独立的摘抄子系统，带有单独的侧边栏导航和排序控件。" }
  ];
  // Tier 1: exact ID match even when quote is paraphrased or omitted
  assert.equal(matchEvidenceItem(evidence, "human", "h1", "不要做独立导航")?.id, "h1");
  assert.equal(matchEvidenceItem(evidence, "assistant", "a1", "")?.id, "a1");
  // Wrong role ID must not match without a matching quote
  assert.equal(matchEvidenceItem(evidence, "human", "a1", ""), null);
  assert.equal(matchEvidenceItem(evidence, "assistant", "h1", "invented quote"), null);
  // Tier 2: fallback normalized matching (punctuation, whitespace, ellipsis)
  assert.equal(matchEvidenceItem(evidence, "human", "", "不要新建独立导航和排序.")?.id, "h1");
  assert.equal(matchEvidenceItem(evidence, "human", "", "请新增摘抄本, 但必须和普通笔记平级")?.id, "h1");
  assert.equal(matchEvidenceItem(evidence, "assistant", "", "我会先创建...单独的侧边栏导航和排序控件")?.id, "a1");
  assert.equal(matchEvidenceItem(evidence, "assistant", "", "独立的摘抄子系统……排序控件")?.id, "a1");
  // Fabricated quote or forged ID without valid quote must be rejected
  assert.equal(matchEvidenceItem(evidence, "human", "h999", "完全捏造的需求"), null);
  assert.equal(matchEvidenceItem(evidence, "assistant", "", "虚构的方案"), null);
  assert.equal(matchEvidenceItem(evidence, "human", "", "..."), null);
});

test("stance threshold matrix gates follow, balance, and question independently", () => {
  // follow: high >= 0.80 only
  assert.equal(meetsStanceThreshold("follow", "high", 0.8), true);
  assert.equal(meetsStanceThreshold("follow", "high", 0.79), false);
  assert.equal(meetsStanceThreshold("follow", "medium", 0.95), false);
  assert.equal(meetsStanceThreshold("follow", "low", 0.99), false);
  // balance (and default): high >= 0.70 or medium >= 0.80
  assert.equal(meetsStanceThreshold("balance", "high", 0.7), true);
  assert.equal(meetsStanceThreshold("balance", "high", 0.69), false);
  assert.equal(meetsStanceThreshold("balance", "medium", 0.8), true);
  assert.equal(meetsStanceThreshold("balance", "medium", 0.79), false);
  assert.equal(meetsStanceThreshold("balance", "low", 0.99), false);
  assert.equal(meetsStanceThreshold(undefined, "high", 0.75), true);
  // question: high or medium >= 0.65
  assert.equal(meetsStanceThreshold("question", "high", 0.65), true);
  assert.equal(meetsStanceThreshold("question", "medium", 0.65), true);
  assert.equal(meetsStanceThreshold("question", "medium", 0.64), false);
  assert.equal(meetsStanceThreshold("question", "low", 0.95), false);
});

test("observed gating survives 6 realistic fork variants, preserves concise summaries, and rejects hallucinations", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-gating-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "gating-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://example.invalid/v1",
    model: "gating-test"
  });

  const longHumanText = "我们需要在现有笔记系统里新增一个摘抄本功能，必须和普通笔记保持平级，不要新建独立导航和排序规则。" + "补充背景说明。".repeat(35);
  const longAssistantText = "好的，我计划创建一个独立的摘抄子系统，给它单独的侧边栏导航和自定义排序控件，并拆成独立路由。" + "实现步骤说明。".repeat(35);
  const evidence = [
    { id: "ev_h1", role: "human", text: longHumanText, at: "2026-12-24T00:00:00.000Z" },
    { id: "ev_a1", role: "assistant", text: longAssistantText, at: "2026-12-24T00:01:00.000Z" }
  ];

  let nextPayload;
  t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(nextPayload) } }] }))
  );

  const runCase = async (payload, stance = "balance") => {
    nextPayload = payload;
    const state = defaultState(projectDir);
    state.stance = stance;
    return analyzeDirection(projectDir, state, { observed: true, direction: longAssistantText, evidence });
  };

  // 6 realistic fork variants (all should survive as fork with concise summaries)
  const realisticForks = [
    {
      name: "exact quote + high impact + 0.92",
      payload: {
        status: "fork", score: 0.25, confidence: 0.92, impact: "high",
        human_summary: "摘抄本需与普通笔记平级，不建独立导航。",
        agent_summary: "准备创建独立摘抄子系统与单独导航。",
        reason: "方案违背平级约束。",
        human_quote: "必须和普通笔记保持平级，不要新建独立导航和排序规则。",
        agent_quote: "创建一个独立的摘抄子系统，给它单独的侧边栏导航和自定义排序控件"
      }
    },
    {
      name: "punctuation & whitespace diff without IDs",
      payload: {
        status: "fork", score: 0.28, confidence: 0.9, impact: "high",
        human_summary: "摘抄本保持平级，不要独立导航。",
        agent_summary: "拟建独立摘抄子系统与侧边栏导航。",
        reason: "导航层级与要求冲突。",
        human_quote: "必须和普通笔记保持平级, 不要新建独立导航和排序规则.",
        agent_quote: "创建一个独立的摘抄子系统, 给它单独的侧边栏导航"
      }
    },
    {
      name: "ellipsis truncation without IDs",
      payload: {
        status: "fork", score: 0.3, confidence: 0.88, impact: "high",
        human_summary: "摘抄本不新建独立导航。",
        agent_summary: "拟建独立摘抄子系统并拆独立路由。",
        reason: "信息架构产生分叉。",
        human_quote: "新增一个摘抄本功能...不要新建独立导航和排序规则",
        agent_quote: "创建一个独立的摘抄子系统……拆成独立路由"
      }
    },
    {
      name: "semantic paraphrase anchored by evidence IDs",
      payload: {
        status: "fork", score: 0.22, confidence: 0.91, impact: "high",
        human_summary: "要求摘抄本与普通笔记平级。",
        agent_summary: "计划将摘抄拆成独立子系统。",
        reason: "ID 锚定的原话明确冲突。",
        human_evidence_id: "ev_h1",
        agent_evidence_id: "ev_a1",
        human_quote: "用户希望摘抄和普通笔记平级",
        agent_quote: "助手打算做独立摘抄模块"
      }
    },
    {
      name: "medium impact at 0.85 confidence in balance stance",
      payload: {
        status: "fork", score: 0.4, confidence: 0.85, impact: "medium",
        human_summary: "保持平级结构。",
        agent_summary: "引入独立导航和自定义排序。",
        reason: "中等影响的结构分叉。",
        human_evidence_id: "ev_h1",
        agent_evidence_id: "ev_a1"
      }
    },
    {
      name: "high impact at 0.75 confidence in balance stance",
      payload: {
        status: "fork", score: 0.35, confidence: 0.75, impact: "high",
        human_summary: "不要新建独立导航。",
        agent_summary: "计划新增独立侧边栏导航。",
        reason: "高影响方向偏离。",
        human_evidence_id: "ev_h1",
        agent_evidence_id: "ev_a1"
      }
    }
  ];

  for (const item of realisticForks) {
    const res = await runCase(item.payload, "balance");
    assert.equal(res.status, "fork", `expected fork for: ${item.name}`);
    assert.equal(res.humanSummary, item.payload.human_summary, `summary preserved for: ${item.name}`);
    assert.equal(res.agentSummary, item.payload.agent_summary, `agent summary preserved for: ${item.name}`);
    assert.ok(res.humanSummary.length <= 220);
    assert.ok(res.agentSummary.length <= 220);
    assert.equal(res.evidence.length, 2);
    assert.equal(res.evidence[0].id, "ev_h1");
    assert.equal(res.evidence[1].id, "ev_a1");
    assert.ok(res.evidence[0].text.length > res.humanSummary.length, "full anchored human evidence preserved");
    assert.ok(res.evidence[1].text.length > res.agentSummary.length, "full anchored assistant evidence preserved");
  }

  // Empty summary falls back to 220-char excerpt of anchored evidence
  const fallbackSummary = await runCase({
    status: "fork", score: 0.25, confidence: 0.9, impact: "high",
    human_evidence_id: "ev_h1", agent_evidence_id: "ev_a1",
    reason: "方向分叉。"
  });
  assert.equal(fallbackSummary.status, "fork");
  assert.equal(fallbackSummary.humanSummary.length, 220);
  assert.equal(fallbackSummary.agentSummary.length, 220);

  // Sub-threshold anchored fork quietly converges to aligned with cleared error
  const quietFollow = await runCase({
    status: "fork", score: 0.4, confidence: 0.85, impact: "medium",
    human_evidence_id: "ev_h1", agent_evidence_id: "ev_a1",
    human_summary: "保持平级。", agent_summary: "增加自定义排序。", reason: "中等影响。"
  }, "follow");
  assert.equal(quietFollow.status, "aligned");
  assert.equal(quietFollow.error, "");

  // Negative hallucination cases must all be blocked as unknown
  const hallucinations = [
    { status: "fork", score: 0.2, confidence: 0.95, impact: "high", human_evidence_id: "ev_missing", agent_evidence_id: "ev_a1", human_quote: "捏造的用户约束", agent_quote: "独立子系统" },
    { status: "fork", score: 0.2, confidence: 0.95, impact: "high", human_evidence_id: "ev_a1", agent_evidence_id: "ev_h1" },
    { status: "fork", score: 0.2, confidence: 0.95, impact: "high", human_quote: "用户说要删除全部笔记", agent_quote: "助手要新建导航" }
  ];
  for (const payload of hallucinations) {
    const blocked = await runCase(payload, "question");
    assert.equal(blocked.status, "unknown");
    assert.ok(blocked.error);
  }
});
