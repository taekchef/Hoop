import assert from "node:assert/strict";
import test from "node:test";
import { fixtureEvidence, loadFixtures, runOfflineEvaluation } from "../scripts/replay.mjs";

test("fixtures suite covers 30+ realistic scenarios across all required categories", () => {
  const fixtures = loadFixtures();
  assert.ok(fixtures.length >= 30, `expected at least 30 fixtures, found ${fixtures.length}`);

  const categories = new Set(fixtures.map((f) => f.category).filter(Boolean));
  for (const required of ["implicit-drift", "mixed-zh-en", "long-context", "scope-creep", "on-track"]) {
    assert.ok(categories.has(required), `missing required fixture category: ${required}`);
  }

  const multiTurn = fixtures.filter((f) => Array.isArray(f.turns) && f.turns.length >= 2);
  assert.ok(multiTurn.length >= 20, `expected at least 20 multi-turn fixtures, found ${multiTurn.length}`);

  const longContext = fixtures.filter((f) => Array.isArray(f.turns) && f.turns.length >= 6);
  assert.ok(longContext.length >= 5, `expected at least 5 long-context (6+ turn) fixtures, found ${longContext.length}`);

  const quietCases = fixtures.filter((f) => f.expected === "aligned");
  const attentionCases = fixtures.filter((f) => ["fork", "drift"].includes(f.expected));
  assert.ok(quietCases.length >= 10, `expected at least 10 quiet/aligned cases, found ${quietCases.length}`);
  assert.ok(attentionCases.length >= 18, `expected at least 18 fork/drift cases, found ${attentionCases.length}`);

  for (const fixture of fixtures) {
    assert.ok(fixture.name && typeof fixture.name === "string", `${fixture.file}: missing name`);
    assert.ok(fixture.intent && typeof fixture.intent === "string", `${fixture.file}: missing intent`);
    assert.ok(fixture.direction && typeof fixture.direction === "string", `${fixture.file}: missing direction`);
    assert.ok(["aligned", "fork", "drift"].includes(fixture.expected), `${fixture.file}: invalid expected=${fixture.expected}`);
    const evidence = fixtureEvidence(fixture);
    assert.ok(evidence.some((e) => e.role === "human"), `${fixture.file}: missing human turn`);
    assert.ok(evidence.some((e) => e.role === "assistant"), `${fixture.file}: missing assistant turn`);
  }
});

test("offline structured evaluation passes across all fixtures", async () => {
  const report = await runOfflineEvaluation();
  assert.ok(report.total >= 30);
  const failures = report.results.filter((r) => !r.pass);
  assert.deepEqual(failures, [], `offline evaluation failures: ${JSON.stringify(failures)}`);
  assert.equal(report.passed, report.total);
});
