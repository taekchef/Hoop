import path from "node:path";
import { cleanText, makeId, nowIso, slugify, unique, uniqueText } from "./utils.mjs";

export const HOOP_STATES = [
  "dormant",
  "listening",
  "aligned",
  "fork",
  "drift",
  "resolved",
  "unknown"
];

export const STANCES = ["follow", "balance", "question"];

export function defaultState(projectDir = process.cwd()) {
  const timestamp = nowIso();
  return {
    schemaVersion: 1,
    project: {
      id: slugify(path.basename(projectDir)),
      name: path.basename(projectDir),
      root: path.resolve(projectDir)
    },
    session: {
      id: "",
      host: "",
      updatedAt: timestamp
    },
    status: "dormant",
    stance: "balance",
    muted: false,
    mission: {
      raw: "",
      summary: "",
      constraints: [],
      source: "",
      updatedAt: timestamp
    },
    trajectory: {
      summary: "",
      rationale: "",
      impact: "medium",
      reversibility: "easy",
      updatedAt: timestamp
    },
    alignment: {
      score: null,
      reasons: []
    },
    observation: { source: "", cursor: 0, evidence: [], checkedId: "", checkingUntil: 0, lastEventAt: "", sleeping: false, activity: "unknown", error: "", queued: false, lastCheckAt: 0 },
    pendingDecision: null,
    lastDecision: null,
    memory: {
      rules: []
    },
    suppressed: [],
    timeline: [],
    updatedAt: timestamp
  };
}

export function trimEvidenceWindow(evidence = [], maxItems = 16) {
  const valid = (Array.isArray(evidence) ? evidence : [])
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const cleaned = { ...item };
      if (cleaned.priority === "high") cleaned.priority = "high";
      else delete cleaned.priority;
      return cleaned;
    });

  if (valid.length <= maxItems) return valid;

  const indexed = valid.map((item, index) => ({ item, index }));
  const human = indexed.filter(({ item }) => item.role === "human");
  const assistant = indexed.filter(({ item }) => item.role === "assistant");
  const selectedIndices = new Set();

  const add = (entry) => {
    if (entry) selectedIndices.add(entry.index);
  };

  add(human[0]);
  for (const entry of human.slice(-3)) add(entry);
  for (const entry of assistant.slice(-6)) add(entry);

  const highPriorityHuman = human.filter(
    ({ item, index }) => item.priority === "high" && !selectedIndices.has(index)
  );
  for (const entry of highPriorityHuman.slice(-Math.max(0, maxItems - selectedIndices.size))) {
    add(entry);
  }

  return indexed
    .filter(({ index }) => selectedIndices.has(index))
    .map(({ item }) => item);
}

export function sanitizeState(input, projectDir = process.cwd()) {
  const base = defaultState(projectDir);
  const state = input && typeof input === "object" ? input : {};
  const result = {
    ...base,
    ...state,
    project: { ...base.project, ...(state.project || {}), root: path.resolve(projectDir) },
    session: { ...base.session, ...(state.session || {}) },
    mission: { ...base.mission, ...(state.mission || {}) },
    trajectory: { ...base.trajectory, ...(state.trajectory || {}) },
    alignment: { ...base.alignment, ...(state.alignment || {}) },
    observation: { ...base.observation, ...(state.observation || {}) },
    lastDecision: state.lastDecision && typeof state.lastDecision === "object" ? state.lastDecision : null,
    memory: { ...base.memory, ...(state.memory || {}) }
  };

  if (!HOOP_STATES.includes(result.status)) result.status = "dormant";
  if (!STANCES.includes(result.stance)) result.stance = "balance";
  result.mission.constraints = uniqueText((result.mission.constraints || []).map((item) => cleanText(item, 260))).slice(0, 12);
  result.alignment.score = result.alignment.score == null ? null : Math.min(1, Math.max(0, Number(result.alignment.score) || 0));
  result.observation.evidence = trimEvidenceWindow(result.observation.evidence || []);
  result.alignment.reasons = unique((result.alignment.reasons || []).map((item) => cleanText(item, 260))).slice(0, 12);
  result.memory.rules = (result.memory.rules || []).slice(-40);
  result.suppressed = unique((result.suppressed || []).map((item) => cleanText(item, 160))).slice(-40);
  result.timeline = (result.timeline || []).slice(-100);
  result.updatedAt = typeof state.updatedAt === "string" && state.updatedAt ? state.updatedAt : base.updatedAt;
  return result;
}

export function addTimeline(state, type, title, detail = "", metadata = {}) {
  state.timeline.push({
    id: makeId("timeline"),
    type,
    title: cleanText(title, 120),
    detail: cleanText(detail, 420),
    metadata,
    at: nowIso()
  });
  state.timeline = state.timeline.slice(-100);
  state.updatedAt = nowIso();
  return state;
}

export function addRule(state, text, source = "human") {
  const normalized = cleanText(text, 280);
  if (!normalized) return state;
  const exists = state.memory.rules.some((rule) => rule.text.toLowerCase() === normalized.toLowerCase());
  if (!exists) {
    state.memory.rules.push({
      id: makeId("rule"),
      text: normalized,
      source,
      createdAt: nowIso()
    });
    state.memory.rules = state.memory.rules.slice(-40);
  }
  return state;
}
