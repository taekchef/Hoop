import path from "node:path";
import { cleanText, makeId, nowIso, redactSecrets, slugify, unique, uniqueText } from "./utils.mjs";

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
    observation: { source: "", cursor: 0, evidence: [], toolActions: [], changedPaths: [], gitBaseline: null, checkedId: "", checkingUntil: 0, lastEventAt: "", sleeping: false, activity: "unknown", error: "", queued: false, lastCheckAt: 0 },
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
  result.observation.evidence = (result.observation.evidence || []).slice(-12);
  result.observation.toolActions = Array.isArray(result.observation.toolActions)
    ? result.observation.toolActions.map(sanitizeToolAction).filter(Boolean).slice(-20)
    : [];
  result.observation.changedPaths = unique(
    (Array.isArray(result.observation.changedPaths) ? result.observation.changedPaths : [])
      .map((item) => cleanText(redactSecrets(item), 240))
  ).slice(-40);
  result.observation.gitBaseline = sanitizeGitBaseline(result.observation.gitBaseline);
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
  const normalized = cleanText(redactSecrets(text), 280);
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

function sanitizeToolAction(action) {
  if (!action || typeof action !== "object") return null;
  const toolName = cleanText(redactSecrets(action.toolName || action.name || ""), 80);
  const summary = cleanText(redactSecrets(action.summary || action.text || ""), 240);
  const paths = unique(
    (Array.isArray(action.paths) ? action.paths : [])
      .map((item) => cleanText(redactSecrets(item), 240))
  ).slice(0, 12);
  if (!toolName && !summary && !paths.length) return null;
  return {
    id: cleanText(action.id || makeId("tool"), 64),
    kind: "tool_action",
    toolName: toolName || "tool",
    ...(action.phase ? { phase: cleanText(action.phase, 24) } : {}),
    ...(action.callId ? { callId: cleanText(action.callId, 80) } : {}),
    paths,
    summary,
    readOnly: Boolean(action.readOnly),
    at: typeof action.at === "string" && action.at ? action.at : nowIso()
  };
}

function sanitizeGitBaseline(baseline) {
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) return null;
  const entries = {};
  if (baseline.entries && typeof baseline.entries === "object" && !Array.isArray(baseline.entries)) {
    for (const [filePath, info] of Object.entries(baseline.entries).slice(0, 200)) {
      const cleanPath = cleanText(redactSecrets(filePath), 240);
      if (!cleanPath || !info || typeof info !== "object") continue;
      entries[cleanPath] = {
        status: cleanText(info.status || "", 8),
        hash: cleanText(info.hash || "", 64)
      };
    }
  }
  return {
    capturedAt: typeof baseline.capturedAt === "string" && baseline.capturedAt ? baseline.capturedAt : nowIso(),
    entries
  };
}

export function addToolAction(state, action) {
  const entry = sanitizeToolAction(action);
  if (!entry) return state;
  state.observation.toolActions ||= [];
  state.observation.toolActions.push(entry);
  state.observation.toolActions = state.observation.toolActions.slice(-20);
  state.updatedAt = nowIso();
  return state;
}

export function addChangedPaths(state, paths = []) {
  if (!Array.isArray(paths) || !paths.length) return state;
  const cleaned = paths.map((item) => cleanText(redactSecrets(item), 240)).filter(Boolean);
  if (!cleaned.length) return state;
  state.observation.changedPaths = unique([...(state.observation.changedPaths || []), ...cleaned]).slice(-40);
  state.updatedAt = nowIso();
  return state;
}
