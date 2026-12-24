import { addTimeline } from "./state.mjs";
import { cleanText, nowIso, uniqueText } from "./utils.mjs";

const CONSTRAINT_MARKERS_EN = /\b(should|must|need to|needs to|do not|don't|doesn't|does not|never|without|keep|preserve|remain|same level|peer[- ]level|instead|avoid|as light as possible|not too|rather than)\b/i;
const CONSTRAINT_MARKERS_ZH = /(应该|必须|需要|不要|不能|不应|绝不|保持|保留|沿用|复用|同一层级|同一层|平级|同级|尽量轻|轻量|不要太|而不是|避免)/;
const CORRECTION_MARKERS_EN = /\b(no[,! ]|not that|instead|actually|i mean|switch to|change to|do not|don't|must|should|keep|preserve|same level|peer[- ]level|wrong|problem)\b/i;
const CORRECTION_MARKERS_ZH = /(不对|不是这样|不是这个|其实|我的意思|改用|改为|换成|应该|必须|不要|不能|保持|保留|沿用|平级|同级|错了|有问题)/;

export function hasConstraintMarker(text) {
  return CONSTRAINT_MARKERS_EN.test(String(text || "")) || CONSTRAINT_MARKERS_ZH.test(String(text || ""));
}

export function isImportantHumanTurn(text) {
  return hasConstraintMarker(text) || looksLikeCorrection(text);
}

function splitSentences(text) {
  return cleanText(text, 2200)
    .split(/(?<=[.!?。！？])\s*|[\n;；]+/)
    .map((part) => cleanText(part, 320))
    .filter(Boolean);
}

export function summarizeIntent(prompt) {
  const text = cleanText(prompt, 2200);
  if (!text) return "";
  const sentences = splitSentences(text);
  const preferred = sentences.find((sentence) => hasConstraintMarker(sentence));
  return cleanText(preferred || sentences[0] || text, 220);
}

export function extractConstraints(prompt, options = {}) {
  const text = cleanText(prompt, 2200);
  if (!text) return [];

  const sentences = splitSentences(text);
  const direct = sentences.filter((sentence) => hasConstraintMarker(sentence));
  const compact = direct.length ? direct : (options.explicitOnly ? [] : sentences.slice(0, 2));

  const negations = [];
  for (const match of text.matchAll(/\b(?:do not|don't|never|without|avoid)\s+([^,.!?;]{2,90})/gi)) {
    negations.push(`Do not ${cleanText(match[1], 100)}`);
  }
  for (const match of text.matchAll(/(?:不要|不能|不应|避免|绝不)([^，。！？；\n]{2,60})/g)) {
    negations.push(`不要${cleanText(match[1], 80)}`);
  }

  return uniqueText([...compact, ...negations]).slice(0, 8);
}

export function looksLikeCorrection(prompt) {
  const text = cleanText(prompt, 2200);
  return CORRECTION_MARKERS_EN.test(text) || CORRECTION_MARKERS_ZH.test(text);
}

function refineMissionSummary(currentSummary, raw) {
  const latest = summarizeIntent(raw);
  if (!latest) return currentSummary;
  const initialClue = cleanText(String(currentSummary || "").split(" → ")[0], 90);
  if (!initialClue || latest.toLowerCase().includes(initialClue.toLowerCase())) {
    return latest;
  }
  return cleanText(`${initialClue} → ${latest}`, 220);
}

export function captureIntent(state, prompt, source = "user", options = {}) {
  const raw = cleanText(prompt, 2200);
  if (!raw) return state;

  if (options.sessionId || options.host) {
    state.session = {
      ...(state.session || {}),
      id: cleanText(options.sessionId || state.session?.id || "", 180),
      host: cleanText(options.host || state.session?.host || "", 80),
      updatedAt: nowIso()
    };
  }

  const isNew = options.newTask === true || !state.mission.raw;
  const constraints = extractConstraints(raw, { explicitOnly: !isNew });

  state.status = "listening";
  state.observation.checkingUntil = 0;
  state.observation.queued = false;
  if (isNew) {
    state.mission.raw = raw;
    state.mission.summary = summarizeIntent(raw);
    state.mission.constraints = constraints;
    state.mission.source = source;
    state.pendingDecision = null;
    state.lastDecision = null;
    state.suppressed = [];
    state.trajectory = {
      summary: "",
      rationale: "",
      impact: "medium",
      reversibility: "easy",
      updatedAt: nowIso()
    };
    state.alignment = { score: null, reasons: [] };
    addTimeline(state, "intent", "Direction captured", state.mission.summary);
  } else {
    state.mission.raw = `${state.mission.raw}\n${raw}`.slice(-4200);
    state.pendingDecision = null;
    state.lastDecision = null;
    if (constraints.length) {
      state.mission.constraints = uniqueText([...state.mission.constraints, ...constraints]).slice(-12);
    }
    if (looksLikeCorrection(raw)) {
      state.mission.summary = refineMissionSummary(state.mission.summary, raw);
      addTimeline(state, "correction", "Direction refined", summarizeIntent(raw));
    } else {
      addTimeline(state, "prompt", "Task continued", summarizeIntent(raw));
    }
  }

  state.mission.updatedAt = nowIso();
  state.alignment = { score: null, reasons: [] };
  state.status = "listening";
  state.updatedAt = nowIso();
  return state;
}

export function missionContext(state) {
  const constraints = state.mission.constraints.length
    ? state.mission.constraints.map((item) => `- ${item}`).join("\n")
    : "- No explicit constraints captured yet.";

  const rules = state.memory.rules.length
    ? state.memory.rules.slice(-6).map((rule) => `- ${rule.text}`).join("\n")
    : "- No retained project rules yet.";

  return [
    "Hoop is a lightweight, advisory direction companion. Work normally and do not ask for approval on routine steps.",
    `Hoop session ID: ${state.session.id || "local"}. Pass this exact value as session_id in every Hoop MCP tool call.`,
    `Current human direction: ${state.mission.summary || "Not captured yet."}`,
    "Explicit constraints:",
    constraints,
    "Retained project rules:",
    rules,
    "Before a high-impact, preference-sensitive, or hard-to-reverse direction fork, call the hoop_check_direction MCP tool. Hoop suggestions never replace the user's own judgment and should not block routine work."
  ].join("\n");
}
