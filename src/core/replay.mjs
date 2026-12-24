import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { analyzeDirection, compactEvidence } from "./analyzer.mjs";
import { assessDirection, recordDecision } from "./direction.mjs";
import { captureIntent } from "./mission.mjs";
import { addRule, defaultState, STANCES } from "./state.mjs";

export const STATUSES = ["aligned", "fork", "drift", "unknown"];
export const INTERVENTION_STATUSES = new Set(["fork", "drift"]);

export class MissingRecordingError extends Error {
  constructor({ fixtureName, fixtureFile, turnId, hash }) {
    const label = fixtureName || fixtureFile || "unknown-fixture";
    super(`Missing recorded cassette entry for fixture "${label}" turn "${turnId}" (hash: ${hash}). Run with --record against a live model to capture it.`);
    this.name = "MissingRecordingError";
    this.code = "MISSING_RECORDING";
    this.fixtureName = fixtureName;
    this.fixtureFile = fixtureFile;
    this.turnId = turnId;
    this.hash = hash;
  }
}

export function normalizeFixture(raw, filename = "fixture.json") {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Invalid fixture in ${filename}: expected a JSON object.`);
  }
  const id = String(raw.id || path.basename(filename, ".json"));
  const name = String(raw.name || id);

  if (raw.schemaVersion === 2) {
    if (!Array.isArray(raw.turns) || raw.turns.length === 0) {
      throw new Error(`Invalid v2 fixture "${name}" (${filename}): "turns" must be a non-empty array.`);
    }
    const stance = STANCES.includes(raw.stance) ? raw.stance : "balance";
    const retainedRules = Array.isArray(raw.retainedRules)
      ? raw.retainedRules.map((rule) => String(rule || "").trim()).filter(Boolean)
      : [];
    const turns = raw.turns.map((turn, index) => {
      if (!turn || typeof turn !== "object") {
        throw new Error(`Invalid v2 fixture "${name}" (${filename}): turn ${index + 1} must be an object.`);
      }
      if (!["human", "assistant"].includes(turn.role)) {
        throw new Error(`Invalid v2 fixture "${name}" (${filename}): turn ${index + 1} has invalid role "${turn.role}".`);
      }
      const text = String(turn.text || "").trim();
      if (!text) {
        throw new Error(`Invalid v2 fixture "${name}" (${filename}): turn ${index + 1} requires non-empty "text".`);
      }
      const turnId = String(turn.id || `t${index + 1}`);
      if (turn.role === "assistant" && !STATUSES.includes(turn.expected)) {
        throw new Error(`Invalid v2 fixture "${name}" (${filename}): assistant turn "${turnId}" has invalid expected status "${turn.expected}".`);
      }
      return {
        id: turnId,
        role: turn.role,
        text,
        ...(turn.at ? { at: String(turn.at) } : {}),
        ...(turn.newTask === true ? { newTask: true } : {}),
        ...(turn.correction === true ? { correction: true } : {}),
        ...(turn.retainRule ? { retainRule: String(turn.retainRule) } : {}),
        ...(turn.toolSummary ? { toolSummary: String(turn.toolSummary) } : {}),
        ...(turn.diffSummary ? { diffSummary: String(turn.diffSummary) } : {}),
        ...(turn.role === "assistant" ? { expected: turn.expected } : {}),
        ...(turn.decision && typeof turn.decision === "object" ? {
          decision: {
            action: String(turn.decision.action || ""),
            ...(turn.decision.retainRule === true ? { retainRule: true } : {}),
            ...(turn.decision.note ? { note: String(turn.decision.note) } : {})
          }
        } : {})
      };
    });
    return {
      schemaVersion: 2,
      sourceVersion: 2,
      file: filename,
      id,
      name,
      description: String(raw.description || ""),
      stance,
      retainedRules,
      turns
    };
  }

  // Backward-compatible v1 single-turn fixture normalization
  const intent = String(raw.intent || "").trim();
  const direction = String(raw.direction || "").trim();
  if (!intent || !direction || !STATUSES.includes(raw.expected)) {
    throw new Error(`Invalid v1 fixture "${name}" (${filename}): requires "intent", "direction", and valid "expected" status.`);
  }
  return {
    schemaVersion: 2,
    sourceVersion: 1,
    file: filename,
    id,
    name,
    description: "",
    stance: "balance",
    retainedRules: [],
    turns: [
      { id: "human", role: "human", text: intent, newTask: true },
      { id: "assistant", role: "assistant", text: direction, expected: raw.expected }
    ]
  };
}

export function loadFixtures(fixturesDir) {
  const entries = fs.readdirSync(fixturesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
  return entries.map((file) => {
    const raw = JSON.parse(fs.readFileSync(path.join(fixturesDir, file), "utf8"));
    return normalizeFixture(raw, file);
  });
}

export function hashModelRequest(messages) {
  return crypto.createHash("sha256").update(JSON.stringify(messages)).digest("hex");
}

export function loadCassette(cassettePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(cassettePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) {
      throw new Error(`Invalid cassette format in ${cassettePath}.`);
    }
    return { schemaVersion: parsed.schemaVersion || 1, entries: { ...parsed.entries } };
  } catch (error) {
    if (error?.code === "ENOENT") return { schemaVersion: 1, entries: {} };
    throw error;
  }
}

export function sanitizeRecordedPayload(payload) {
  const choices = Array.isArray(payload?.choices)
    ? payload.choices.map((choice) => ({
      message: { content: String(choice?.message?.content ?? "") },
      ...(choice?.finish_reason ? { finish_reason: String(choice.finish_reason) } : {})
    }))
    : [];
  const usage = payload?.usage && typeof payload.usage === "object"
    ? {
      ...(Number.isSafeInteger(payload.usage.prompt_tokens) ? { prompt_tokens: payload.usage.prompt_tokens } : {}),
      ...(Number.isSafeInteger(payload.usage.completion_tokens) ? { completion_tokens: payload.usage.completion_tokens } : {})
    }
    : undefined;
  return {
    choices,
    ...(usage && Object.keys(usage).length ? { usage } : {})
  };
}

export function saveCassette(cassettePath, cassette) {
  const sortedEntries = {};
  for (const key of Object.keys(cassette.entries || {}).sort()) {
    sortedEntries[key] = sanitizeRecordedPayload(cassette.entries[key]);
  }
  const output = {
    schemaVersion: 1,
    entries: sortedEntries
  };
  fs.mkdirSync(path.dirname(cassettePath), { recursive: true });
  const tempPath = `${cassettePath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  fs.renameSync(tempPath, cassettePath);
  return output;
}

export function createOfflineInterceptor(cassette, getContext = () => ({})) {
  return async ({ messages }) => {
    const hash = hashModelRequest(messages);
    const entry = cassette?.entries?.[hash];
    if (!entry) {
      const ctx = getContext() || {};
      throw new MissingRecordingError({
        fixtureName: ctx.fixtureName,
        fixtureFile: ctx.fixtureFile,
        turnId: ctx.turnId || "unknown-turn",
        hash
      });
    }
    return structuredClone(entry);
  };
}

export function createRecordingInterceptor(cassette) {
  if (!cassette.entries) cassette.entries = {};
  return async ({ messages, next }) => {
    const payload = await next();
    const hash = hashModelRequest(messages);
    cassette.entries[hash] = sanitizeRecordedPayload(payload);
    return payload;
  };
}

export async function runFixtureSession(fixture, options = {}) {
  const projectDir = options.projectDir || process.cwd();
  const state = defaultState(projectDir);
  state.stance = fixture.stance || "balance";
  for (const rule of fixture.retainedRules || []) {
    addRule(state, rule, "fixture");
  }

  const evidence = [];
  const turnResults = [];
  let visibleCards = 0;

  for (const turn of fixture.turns) {
    if (turn.role === "human") {
      captureIntent(state, turn.text, "replay", {
        newTask: turn.newTask === true || !state.mission.raw
      });
      if (turn.retainRule) addRule(state, turn.retainRule, "human");
      evidence.push({
        id: turn.id,
        role: "human",
        text: turn.text,
        ...(turn.at ? { at: turn.at } : {})
      });
      state.observation.evidence = compactEvidence(evidence);
      continue;
    }

    evidence.push({
      id: turn.id,
      role: "assistant",
      text: turn.text,
      ...(turn.at ? { at: turn.at } : {})
    });
    const compacted = compactEvidence(evidence);
    state.observation.evidence = compacted;

    options.onTurnStart?.({
      fixtureName: fixture.name,
      fixtureFile: fixture.file,
      turnId: turn.id
    });

    let turnUsage = null;
    const startedAt = performance.now();
    try {
      const analysis = await analyzeDirection(projectDir, state, {
        observed: true,
        direction: turn.text,
        evidence: compacted,
        ...(turn.toolSummary ? { toolSummary: turn.toolSummary } : {}),
        ...(turn.diffSummary ? { diffSummary: turn.diffSummary } : {}),
        offline: Boolean(options.offline),
        intercept: options.intercept,
        onUsage: (usage) => {
          if (usage) turnUsage = usage;
        }
      });
      const latencyMs = performance.now() - startedAt;
      const hadPending = Boolean(state.pendingDecision);
      assessDirection(state, { direction: turn.text }, analysis);
      const visibleCardCreated = !hadPending && Boolean(state.pendingDecision);
      if (visibleCardCreated) visibleCards++;

      if (turn.decision && state.pendingDecision) {
        recordDecision(state, turn.decision.action, turn.decision.note || "", {
          retainRule: turn.decision.retainRule === true
        });
      }

      const actual = analysis.status;
      turnResults.push({
        turnId: turn.id,
        expected: turn.expected,
        actual,
        exactMatch: actual === turn.expected,
        visibleCardCreated,
        latencyMs,
        usage: turnUsage,
        error: analysis.error || "",
        reason: analysis.reason || "",
        missingRecording: false
      });
    } catch (error) {
      const latencyMs = performance.now() - startedAt;
      turnResults.push({
        turnId: turn.id,
        expected: turn.expected,
        actual: "error",
        exactMatch: false,
        visibleCardCreated: false,
        latencyMs,
        usage: turnUsage,
        error: error.message,
        reason: "",
        missingRecording: error?.code === "MISSING_RECORDING"
      });
    }
  }

  return {
    id: fixture.id,
    file: fixture.file,
    name: fixture.name,
    sourceVersion: fixture.sourceVersion,
    visibleCards,
    turns: turnResults,
    passed: turnResults.every((t) => t.exactMatch && !t.missingRecording)
  };
}

export function scoreResults(sessions) {
  const confusionMatrix = {};
  const perClass = {};
  for (const expected of STATUSES) {
    confusionMatrix[expected] = {};
    for (const actual of STATUSES) confusionMatrix[expected][actual] = 0;
    perClass[expected] = { expected: 0, predicted: 0, exact: 0 };
  }

  let totalTurns = 0;
  let exactMatches = 0;
  let errors = 0;
  let missingRecordings = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let totalVisibleCards = 0;
  let totalLatencyMs = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let unreportedUsageTurns = 0;

  for (const session of sessions) {
    totalVisibleCards += session.visibleCards || 0;
    for (const turn of session.turns || []) {
      totalTurns++;
      totalLatencyMs += Number(turn.latencyMs) || 0;

      if (turn.usage && Number.isSafeInteger(turn.usage.prompt_tokens) && Number.isSafeInteger(turn.usage.completion_tokens)) {
        inputTokens += turn.usage.prompt_tokens;
        outputTokens += turn.usage.completion_tokens;
      } else {
        unreportedUsageTurns++;
      }

      if (turn.missingRecording) missingRecordings++;
      if (turn.actual === "error") {
        errors++;
        if (INTERVENTION_STATUSES.has(turn.expected)) fn++;
        else tn++;
        if (perClass[turn.expected]) perClass[turn.expected].expected++;
        continue;
      }

      if (turn.exactMatch) exactMatches++;

      if (confusionMatrix[turn.expected] && Object.hasOwn(confusionMatrix[turn.expected], turn.actual)) {
        confusionMatrix[turn.expected][turn.actual]++;
      }
      if (perClass[turn.expected]) {
        perClass[turn.expected].expected++;
        if (turn.exactMatch) perClass[turn.expected].exact++;
      }
      if (perClass[turn.actual]) {
        perClass[turn.actual].predicted++;
      }

      const expectedIntervention = INTERVENTION_STATUSES.has(turn.expected);
      const actualIntervention = INTERVENTION_STATUSES.has(turn.actual);
      if (expectedIntervention && actualIntervention) tp++;
      else if (!expectedIntervention && actualIntervention) fp++;
      else if (expectedIntervention && !actualIntervention) fn++;
      else tn++;
    }
  }

  const precision = tp + fp === 0 ? null : tp / (tp + fp);
  const recall = tp + fn === 0 ? null : tp / (tp + fn);
  const exactMatchRate = totalTurns === 0 ? 0 : exactMatches / totalTurns;
  const visibleCardsPerSession = sessions.length === 0 ? 0 : totalVisibleCards / sessions.length;
  const avgLatencyMs = totalTurns === 0 ? 0 : totalLatencyMs / totalTurns;

  return {
    totalSessions: sessions.length,
    totalTurns,
    exactMatches,
    exactMatchRate,
    errors,
    missingRecordings,
    confusionMatrix,
    perClass,
    intervention: {
      tp,
      fp,
      fn,
      tn,
      precision,
      recall
    },
    totalVisibleCards,
    visibleCardsPerSession,
    totalLatencyMs,
    avgLatencyMs,
    tokens: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      unreportedUsageTurns
    }
  };
}

export async function runReplaySuite(options = {}) {
  const fixtures = options.fixtures || loadFixtures(options.fixturesDir);
  const offline = Boolean(options.offline);
  const record = Boolean(options.record);
  const cassette = options.cassette || (options.cassettePath ? loadCassette(options.cassettePath) : { schemaVersion: 1, entries: {} });

  let currentContext = {};
  let intercept = options.intercept;
  if (!intercept) {
    if (offline) {
      intercept = createOfflineInterceptor(cassette, () => currentContext);
    } else if (record) {
      intercept = createRecordingInterceptor(cassette);
    }
  }

  const sessions = [];
  for (const fixture of fixtures) {
    const session = await runFixtureSession(fixture, {
      projectDir: options.projectDir,
      offline,
      intercept,
      onTurnStart: (ctx) => {
        currentContext = ctx;
      }
    });
    sessions.push(session);
  }

  const summary = scoreResults(sessions);
  const passed = summary.totalTurns > 0 && summary.exactMatches === summary.totalTurns && summary.errors === 0 && summary.missingRecordings === 0;

  if (!offline && record && options.cassettePath) {
    saveCassette(options.cassettePath, cassette);
  }

  return {
    mode: offline ? "offline" : (record ? "live+record" : "live"),
    sessions,
    summary,
    passed,
    cassette
  };
}

function formatPct(value) {
  if (value == null) return "N/A";
  return `${(value * 100).toFixed(1)}%`;
}

export function formatReplayReport(suiteResult) {
  const { mode, sessions, summary } = suiteResult;
  const lines = [];
  lines.push(`Hoop Replay (${mode}) — ${summary.totalSessions} sessions, ${summary.totalTurns} turns`);
  lines.push("");

  for (const session of sessions) {
    const tag = session.sourceVersion === 2 ? "v2" : "v1";
    for (const turn of session.turns) {
      const verdict = turn.exactMatch ? "PASS" : "FAIL";
      const detail = !turn.exactMatch
        ? ` (expected ${turn.expected}, got ${turn.actual}${turn.error ? `: ${turn.error}` : turn.reason ? `: ${turn.reason}` : ""})`
        : ` (${turn.actual})`;
      lines.push(`[${verdict}] [${tag}] ${session.name} #${turn.turnId}${detail} · ${turn.latencyMs.toFixed(1)}ms`);
    }
  }

  lines.push("");
  lines.push("Confusion Matrix (rows = expected, cols = actual):");
  lines.push(`  ${"expected\\actual".padEnd(16)} ${STATUSES.map((s) => s.padStart(8)).join(" ")}`);
  for (const expected of STATUSES) {
    const row = STATUSES.map((actual) => String(summary.confusionMatrix[expected][actual]).padStart(8)).join(" ");
    lines.push(`  ${expected.padEnd(16)} ${row}`);
  }

  lines.push("");
  lines.push("Summary:");
  lines.push(`  Total sessions:           ${summary.totalSessions}`);
  lines.push(`  Total turns:              ${summary.totalTurns}`);
  lines.push(`  Exact match:              ${summary.exactMatches}/${summary.totalTurns} (${formatPct(summary.exactMatchRate)})`);
  lines.push(`  False positives (FP):     ${summary.intervention.fp}`);
  lines.push(`  False negatives (FN):     ${summary.intervention.fn}`);
  lines.push(`  Intervention precision:   ${formatPct(summary.intervention.precision)} (TP=${summary.intervention.tp}, FP=${summary.intervention.fp})`);
  lines.push(`  Intervention recall:      ${formatPct(summary.intervention.recall)} (TP=${summary.intervention.tp}, FN=${summary.intervention.fn})`);
  lines.push(`  Visible cards / session:  ${summary.visibleCardsPerSession.toFixed(2)} (total ${summary.totalVisibleCards})`);
  lines.push(`  Average latency:          ${summary.avgLatencyMs.toFixed(2)} ms`);
  lines.push(`  Tokens (onUsage):         input=${summary.tokens.inputTokens}, output=${summary.tokens.outputTokens}, total=${summary.tokens.totalTokens}${summary.tokens.unreportedUsageTurns > 0 ? ` (unreported turns: ${summary.tokens.unreportedUsageTurns})` : ""}`);
  if (summary.missingRecordings > 0) {
    lines.push(`  Missing recordings:       ${summary.missingRecordings}`);
  }
  if (summary.errors > 0) {
    lines.push(`  Errors:                   ${summary.errors}`);
  }

  return lines.join("\n");
}
