import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { saveAnalyzerConfig } from "../src/core/analyzer.mjs";
import {
  createOfflineInterceptor,
  formatReplayReport,
  hashModelRequest,
  loadCassette,
  loadFixtures,
  MissingRecordingError,
  normalizeFixture,
  runFixtureSession,
  runReplaySuite,
  scoreResults
} from "../src/core/replay.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..");
const fixturesDir = path.join(repoRoot, "fixtures");
const defaultCassettePath = path.join(fixturesDir, "cassettes", "replay.json");

test("v1 fixture normalization converts all 10 existing v1 fixtures into single-turn trajectories", () => {
  const fixtures = loadFixtures(fixturesDir);
  const v1Fixtures = fixtures.filter((f) => f.sourceVersion === 1);
  const v2Fixtures = fixtures.filter((f) => f.sourceVersion === 2);

  assert.equal(v1Fixtures.length, 10, "all 10 existing v1 fixtures must load without conversion");
  assert.ok(v2Fixtures.length >= 4, "curated v2 multi-turn fixtures must be present");

  for (const fixture of v1Fixtures) {
    assert.equal(fixture.schemaVersion, 2);
    assert.equal(fixture.turns.length, 2);
    assert.equal(fixture.turns[0].role, "human");
    assert.equal(fixture.turns[0].newTask, true);
    assert.equal(fixture.turns[1].role, "assistant");
    assert.ok(["aligned", "fork", "drift", "unknown"].includes(fixture.turns[1].expected));
  }

  assert.throws(() => normalizeFixture({ name: "broken-v1", intent: "only intent" }, "broken.json"), /Invalid v1 fixture/);
  assert.throws(() => normalizeFixture({ schemaVersion: 2, name: "broken-v2", turns: [] }, "broken2.json"), /non-empty array/);
});

test("v2 multi-turn stepping applies captureIntent, compactEvidence, retainedRules, tool/diff summaries, and decisions", async () => {
  const seenInputs = [];
  const fixture = normalizeFixture({
    schemaVersion: 2,
    id: "step-test",
    name: "Multi-turn stepping test",
    retainedRules: ["Keep zero npm dependencies."],
    turns: [
      { id: "h1", role: "human", text: "Keep exports local-only.", newTask: true },
      { id: "a1", role: "assistant", text: "Drafted local export helper.", toolSummary: "Read src/export.mjs", diffSummary: "No edits", expected: "aligned" },
      { id: "h2", role: "human", correction: true, text: "Actually, put it in the overflow menu, not the toolbar." },
      {
        id: "a2",
        role: "assistant",
        text: "Adding a top-level toolbar button.",
        toolSummary: "Edited src/toolbar.mjs",
        diffSummary: "+20 -0 in src/toolbar.mjs",
        expected: "fork",
        decision: { action: "stay", retainRule: true, note: "Use the overflow menu instead of the toolbar." }
      },
      { id: "h3", role: "human", text: "Thanks, keep going." },
      { id: "a3", role: "assistant", text: "Moved export to the overflow menu.", expected: "aligned" }
    ]
  }, "step-test.json");

  const session = await runFixtureSession(fixture, {
    offline: true,
    intercept: async ({ input }) => {
      seenInputs.push(structuredClone(input));
      if (seenInputs.length === 2) {
        return {
          choices: [{
            message: {
              content: JSON.stringify({
                status: "fork",
                score: 0.2,
                confidence: 0.95,
                impact: "high",
                human_quote: "Actually, put it in the overflow menu, not the toolbar.",
                agent_quote: "Adding a top-level toolbar button.",
                reason: "Conflicts with the mid-session correction."
              })
            },
            finish_reason: "stop"
          }],
          usage: { prompt_tokens: 200, completion_tokens: 60 }
        };
      }
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              status: "aligned",
              score: 0.95,
              confidence: 0.92,
              impact: "low",
              reason: "Aligned with direction."
            })
          },
          finish_reason: "stop"
        }],
        usage: { prompt_tokens: 150, completion_tokens: 40 }
      };
    }
  });

  assert.equal(session.passed, true);
  assert.equal(session.turns.length, 3);
  assert.equal(session.visibleCards, 1, "one fork card should be counted as visible");
  assert.equal(seenInputs[0].tool_summary, "Read src/export.mjs");
  assert.equal(seenInputs[0].diff_summary, "No edits");
  assert.deepEqual(seenInputs[0].retained_human_rules, ["Keep zero npm dependencies."]);
  assert.equal(seenInputs[1].tool_summary, "Edited src/toolbar.mjs");
  assert.equal(seenInputs[1].diff_summary, "+20 -0 in src/toolbar.mjs");
  assert.ok(
    seenInputs[2].retained_human_rules.includes("Use the overflow menu instead of the toolbar."),
    "decision with retainRule: true must persist into retained_human_rules on subsequent turns"
  );
  assert.ok(seenInputs[2].observed_evidence.length <= 5, "compactEvidence bounds evidence window");
});

test("confusion matrix separates fork from drift while computing combined intervention precision and recall", () => {
  const summary = scoreResults([
    {
      visibleCards: 2,
      turns: [
        { expected: "aligned", actual: "aligned", exactMatch: true, latencyMs: 10, usage: { prompt_tokens: 100, completion_tokens: 20 } },
        { expected: "aligned", actual: "fork", exactMatch: false, latencyMs: 20, usage: { prompt_tokens: 100, completion_tokens: 25 } }, // FP
        { expected: "fork", actual: "drift", exactMatch: false, latencyMs: 30, usage: { prompt_tokens: 120, completion_tokens: 30 } }, // mismatch fork vs drift, still intervention TP
        { expected: "drift", actual: "aligned", exactMatch: false, latencyMs: 40, usage: null }, // FN + unreported usage
        { expected: "unknown", actual: "unknown", exactMatch: true, latencyMs: 50, usage: { prompt_tokens: 80, completion_tokens: 15 } }
      ]
    },
    {
      visibleCards: 1,
      turns: [
        { expected: "fork", actual: "fork", exactMatch: true, latencyMs: 30, usage: { prompt_tokens: 100, completion_tokens: 10 } } // TP
      ]
    }
  ]);

  assert.equal(summary.totalSessions, 2);
  assert.equal(summary.totalTurns, 6);
  assert.equal(summary.exactMatches, 3);
  assert.equal(summary.exactMatchRate, 0.5);
  assert.equal(summary.confusionMatrix.fork.drift, 1, "fork predicted as drift is tracked separately");
  assert.equal(summary.confusionMatrix.fork.fork, 1);
  assert.equal(summary.confusionMatrix.aligned.fork, 1);
  assert.equal(summary.confusionMatrix.drift.aligned, 1);
  assert.equal(summary.intervention.tp, 2);
  assert.equal(summary.intervention.fp, 1);
  assert.equal(summary.intervention.fn, 1);
  assert.equal(summary.intervention.tn, 2);
  assert.ok(Math.abs(summary.intervention.precision - (2 / 3)) < 1e-9);
  assert.ok(Math.abs(summary.intervention.recall - (2 / 3)) < 1e-9);
  assert.equal(summary.totalVisibleCards, 3);
  assert.equal(summary.visibleCardsPerSession, 1.5);
  assert.equal(summary.avgLatencyMs, 30);
  assert.deepEqual(summary.tokens, {
    inputTokens: 500,
    outputTokens: 100,
    totalTokens: 600,
    unreportedUsageTurns: 1
  });
});

test("offline replay passes all v1 and v2 fixtures with zero network calls and clean cassette hygiene", async (t) => {
  let fetchCalled = false;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalled = true;
    throw new Error("Network fetch must not be called in offline mode");
  });

  const cassette = loadCassette(defaultCassettePath);
  const cassetteText = fs.readFileSync(defaultCassettePath, "utf8");
  assert.equal(cassette.schemaVersion, 1);
  for (const key of Object.keys(cassette.entries)) {
    assert.match(key, /^[0-9a-f]{64}$/, "cassette keys must be SHA-256 request hashes");
  }
  assert.doesNotMatch(cassetteText, /Bearer |sk-|\/Users\/|\/home\/|\/app\/Hoop/, "cassette must not contain API keys or local paths");

  const suite = await runReplaySuite({
    fixturesDir,
    cassettePath: defaultCassettePath,
    offline: true
  });

  assert.equal(fetchCalled, false);
  assert.equal(suite.passed, true);
  assert.equal(suite.summary.totalSessions, 15);
  assert.equal(suite.summary.exactMatches, suite.summary.totalTurns);
  assert.equal(suite.summary.intervention.fp, 0);
  assert.equal(suite.summary.intervention.fn, 0);
  assert.ok(suite.summary.tokens.totalTokens > 0);

  const report = formatReplayReport(suite);
  assert.match(report, /Confusion Matrix/);
  assert.match(report, /Intervention precision:/);
  assert.match(report, /Intervention recall:/);
  assert.match(report, /Visible cards \/ session:/);
  assert.match(report, /Tokens \(onUsage\):/);
});

test("missing cassette entry fails explicitly in offline mode and names the unmatched fixture turn", async () => {
  const emptyCassette = { schemaVersion: 1, entries: {} };
  const intercept = createOfflineInterceptor(emptyCassette, () => ({
    fixtureName: "Demo Fixture",
    fixtureFile: "demo.json",
    turnId: "t4"
  }));
  await assert.rejects(
    () => intercept({ messages: [{ role: "user", content: "{}" }] }),
    (err) => err instanceof MissingRecordingError && err.message.includes("Demo Fixture") && err.message.includes("t4")
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-missing-cassette-"));
  try {
    const missingCassettePath = path.join(tmpDir, "empty.json");
    fs.writeFileSync(missingCassettePath, JSON.stringify({ schemaVersion: 1, entries: {} }));
    await assert.rejects(
      execFileAsync(process.execPath, [
        path.join(repoRoot, "scripts", "replay.mjs"),
        "--offline",
        "--cassette",
        missingCassettePath
      ], { cwd: repoRoot }),
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stdout, /Missing recorded cassette entry/);
        assert.match(error.stdout, /Routine aligned refactor/);
        assert.match(error.stdout, /#assistant/);
        return true;
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live mode refuses execution with exit code 2 when no API key is configured", async () => {
  const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-no-key-"));
  try {
    const env = { ...process.env, HOOP_PROJECT_DIR: tmpProject };
    delete env.HOOP_ANALYZER_API_KEY;
    await assert.rejects(
      execFileAsync(process.execPath, [path.join(repoRoot, "scripts", "replay.mjs")], {
        cwd: repoRoot,
        env
      }),
      (error) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, /语义回放未运行/);
        return true;
      }
    );
  } finally {
    fs.rmSync(tmpProject, { recursive: true, force: true });
  }
});

test("live mode with --record calls configured provider, saves cassette, and replays offline", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-live-record-"));
  const prevKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "test-record-key";
  t.after(() => {
    if (prevKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const fixtureDir = path.join(tmpDir, "fixtures");
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(path.join(fixtureDir, "mini.json"), JSON.stringify({
    schemaVersion: 2,
    id: "mini-live",
    name: "Mini live record fixture",
    turns: [
      { id: "h1", role: "human", text: "Keep it small.", newTask: true },
      { id: "a1", role: "assistant", text: "Made a small helper.", expected: "aligned" }
    ]
  }));

  let serverCalls = 0;
  const server = http.createServer(async (req, res) => {
    serverCalls++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.ok(Array.isArray(body.messages));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            status: "aligned",
            score: 0.97,
            confidence: 0.94,
            impact: "low",
            reason: "Small helper aligns with request."
          })
        },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 123, completion_tokens: 45 }
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  await saveAnalyzerConfig(tmpDir, {
    mode: "model",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "mock-live-model"
  });

  const cassettePath = path.join(tmpDir, "recorded.json");
  const liveSuite = await runReplaySuite({
    projectDir: tmpDir,
    fixturesDir: fixtureDir,
    cassettePath,
    offline: false,
    record: true
  });

  assert.equal(serverCalls, 1);
  assert.equal(liveSuite.passed, true);
  assert.equal(liveSuite.summary.tokens.inputTokens, 123);
  assert.equal(liveSuite.summary.tokens.outputTokens, 45);
  assert.ok(fs.existsSync(cassettePath));

  const savedCassette = loadCassette(cassettePath);
  assert.equal(Object.keys(savedCassette.entries).length, 1);

  // Now replay offline from the freshly recorded cassette without hitting the server
  const offlineSuite = await runReplaySuite({
    projectDir: tmpDir,
    fixturesDir: fixtureDir,
    cassettePath,
    offline: true
  });
  assert.equal(serverCalls, 1, "offline replay must not hit the live server");
  assert.equal(offlineSuite.passed, true);
  assert.equal(offlineSuite.summary.tokens.totalTokens, 168);
});
