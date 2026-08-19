import { addRule, addTimeline } from "./state.mjs";
import { clamp, cleanText, makeId, nowIso, unique } from "./utils.mjs";

const CONFLICT_RULES = [
  {
    name: "peer-level versus separate subsystem",
    mission: ["peer-level", "peer level", "same level", "normal notebook", "like other notes", "existing note model"],
    direction: ["separate", "dedicated", "specialized", "independent", "subsystem", "own navigation", "own ordering", "new hierarchy"],
    reason: "The proposed path introduces a separate system while the human direction asks to preserve the existing peer-level model."
  },
  {
    name: "reuse versus replacement",
    mission: ["reuse", "existing", "preserve", "keep"],
    direction: ["replace", "rewrite", "new model", "new store", "new system", "from scratch"],
    reason: "The proposed path replaces an existing structure that the human direction appears to preserve or reuse."
  },
  {
    name: "lightweight versus heavy workflow",
    mission: ["light", "lightweight", "simple", "quiet", "not too heavy", "as light as possible"],
    direction: ["dashboard", "control center", "approval workflow", "multi-step approval", "mandatory review", "project management board"],
    reason: "The proposed path adds a heavier workflow than the human direction calls for."
  },
  {
    name: "advisory versus blocking",
    mission: ["non-blocking", "suggest", "not restrict", "no restriction", "stay silent", "never force"],
    direction: ["block", "require approval", "mandatory", "prevent execution", "gate every", "approval for every"],
    reason: "The proposed path adds mandatory control where the human direction asks for advisory, non-blocking guidance."
  },
  {
    name: "integration versus replacement",
    mission: ["integrate", "inside codex", "inside claude", "existing coding agent", "not replace"],
    direction: ["replace codex", "new coding agent", "new chat interface", "wrapper as the only entry", "switch away"],
    reason: "The proposed path replaces the existing agent instead of integrating with it."
  }
];

function includesAny(haystack, needles) {
  return needles.some((needle) => haystack.includes(needle));
}

function tokens(text) {
  return new Set(cleanText(text, 3000).toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) || []);
}

function overlapScore(a, b) {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  let common = 0;
  for (const token of left) if (right.has(token)) common += 1;
  return common / Math.max(1, Math.min(left.size, right.size));
}

function extractForbiddenPhrases(missionText) {
  const phrases = [];
  for (const match of missionText.matchAll(/\b(?:do not|don't|never|without|avoid|no)\s+([^,.!?;]{2,80})/gi)) {
    const phrase = cleanText(match[1], 90).toLowerCase();
    const useful = phrase
      .split(/\b(?:and|or|but|because|while|when|that|which)\b/i)[0]
      .trim();
    if (useful.length >= 3) phrases.push(useful);
  }
  return unique(phrases);
}

export function assessDirection(state, proposal = {}) {
  const direction = cleanText(proposal.direction || proposal.summary || "", 1400);
  const why = cleanText(proposal.why || proposal.rationale || "", 800);
  const impact = ["low", "medium", "high"].includes(proposal.impact) ? proposal.impact : "medium";
  const reversibility = ["easy", "moderate", "hard"].includes(proposal.reversibility)
    ? proposal.reversibility
    : "easy";
  const alternatives = Array.isArray(proposal.alternatives)
    ? proposal.alternatives.map((item) => cleanText(item, 260)).filter(Boolean).slice(0, 5)
    : [];

  if (!direction) {
    return { state, result: { status: "unknown", score: 1, reasons: ["No proposed direction was provided."] } };
  }

  const missionText = [
    state.mission.raw,
    state.mission.summary,
    ...state.mission.constraints,
    ...state.memory.rules.map((rule) => rule.text)
  ].join(" ").toLowerCase();
  const directionText = `${direction} ${why}`.toLowerCase();
  const reasons = [];

  for (const rule of CONFLICT_RULES) {
    if (includesAny(missionText, rule.mission) && includesAny(directionText, rule.direction)) {
      reasons.push(rule.reason);
    }
  }

  // Direct negative constraints are a fallback for cases not already covered by a
  // product-level conflict rule. Avoid counting the same structural conflict twice.
  if (reasons.length === 0) {
    for (const forbidden of extractForbiddenPhrases(missionText)) {
      const importantTokens = forbidden.split(/\s+/).filter((token) => token.length > 3).slice(0, 4);
      if (importantTokens.length && importantTokens.every((token) => directionText.includes(token))) {
        reasons.push(`The proposed direction appears to reintroduce something the human explicitly excluded: “${forbidden}”.`);
      }
    }
  }

  const overlap = overlapScore(missionText, directionText);
  let score = 0.92;
  score -= reasons.length * 0.31;
  if (overlap < 0.08 && impact === "high") score -= 0.08;
  if (reversibility === "hard" && reasons.length) score -= 0.08;
  score = clamp(score);

  const signature = cleanText(`${state.mission.summary}|${direction}`, 160).toLowerCase();
  const suppressed = state.suppressed.includes(signature);
  const policy = {
    follow: { fork: 0.62, drift: 0.28, surfaceChoice: false },
    balance: { fork: 0.78, drift: 0.38, surfaceChoice: true },
    question: { fork: 0.88, drift: 0.45, surfaceChoice: true }
  }[state.stance] || { fork: 0.78, drift: 0.38, surfaceChoice: true };
  const meaningfulChoice = policy.surfaceChoice && alternatives.length >= 2 && impact === "high";

  let status = "aligned";
  if (!suppressed) {
    if (score <= policy.drift || (reasons.length >= 2 && reversibility === "hard")) status = "drift";
    else if (score < policy.fork || meaningfulChoice) status = "fork";
  }

  const detectedStatus = status;

  state.trajectory = {
    summary: direction,
    rationale: why,
    impact,
    reversibility,
    updatedAt: nowIso()
  };
  state.alignment = { score, reasons: unique(reasons) };
  state.status = status;

  if (["fork", "drift"].includes(status) && !state.muted) {
    state.pendingDecision = {
      id: makeId("decision"),
      signature,
      kind: status,
      title: status === "drift" ? "This may be moving away" : "A different direction is forming",
      humanDirection: state.mission.summary || state.mission.constraints[0] || state.mission.raw,
      agentDirection: direction,
      why: why || reasons[0] || "This direction could materially change the result.",
      reasons: unique(reasons),
      impact,
      reversibility,
      alternatives,
      createdAt: nowIso()
    };
    addTimeline(state, status, status === "drift" ? "Possible drift noticed" : "Meaningful fork noticed", direction, { score });
  } else {
    if (state.muted && ["fork", "drift"].includes(status)) state.status = "aligned";
    state.pendingDecision = null;
    addTimeline(
      state,
      "aligned",
      state.muted && ["fork", "drift"].includes(status) ? "Direction checked quietly" : "Direction checked",
      direction,
      { score, detectedStatus }
    );
  }

  return {
    state,
    result: {
      status: state.status,
      detectedStatus,
      score,
      reasons: unique(reasons),
      pendingDecision: state.pendingDecision,
      advisory: true,
      muted: state.muted
    }
  };
}

export function recordDecision(state, action, note = "") {
  const pending = state.pendingDecision;
  const normalized = String(action || "").toLowerCase();
  let guidance = "";

  if (!pending) {
    return { state, result: { ok: false, message: "There is no unresolved Hoop decision." } };
  }

  if (normalized === "stay") {
    const rule = cleanText(note || pending.humanDirection || state.mission.summary, 280);
    addRule(state, rule, "human-decision");
    guidance = [
      `Stay with the human direction: ${pending.humanDirection}`,
      `Revise the current approach so it does not continue toward: ${pending.agentDirection}`,
      pending.reasons[0] ? `Reason: ${pending.reasons[0]}` : "Keep the change lightweight and consistent with the existing intent."
    ].join("\n");
    state.status = "resolved";
    addTimeline(state, "decision", "Human direction retained", rule);
    state.pendingDecision = null;
  } else if (normalized === "compare") {
    guidance = [
      "Pause implementation briefly and compare the two directions.",
      `Human direction: ${pending.humanDirection}`,
      `Current proposed direction: ${pending.agentDirection}`,
      "Explain the user-facing and architectural consequences, reversibility, and the smallest experiment that would distinguish them. Do not choose on the user's behalf."
    ].join("\n");
    pending.selectedAction = "compare";
    addTimeline(state, "decision", "Comparison requested", pending.agentDirection);
    state.status = "fork";
  } else if (normalized === "ignore") {
    state.suppressed.push(pending.signature);
    state.suppressed = unique(state.suppressed).slice(-40);
    guidance = "Continue with the current direction. Hoop will not raise this same concern again during this task.";
    state.status = "aligned";
    addTimeline(state, "decision", "Concern ignored", pending.agentDirection);
    state.pendingDecision = null;
  } else {
    return { state, result: { ok: false, message: "Action must be stay, compare, or ignore." } };
  }

  state.lastDecision = {
    id: makeId("response"),
    decisionId: pending.id,
    action: normalized,
    guidance,
    at: nowIso()
  };
  state.updatedAt = nowIso();
  return { state, result: { ok: true, action: normalized, guidance, status: state.status, decisionId: pending.id } };
}

export function finishTask(state, summary = "") {
  const detail = cleanText(summary, 600);
  if (state.pendingDecision && !state.muted) {
    state.status = state.pendingDecision.kind === "drift" ? "drift" : "fork";
    addTimeline(state, "finish", "Agent attempted to finish with an unresolved direction", detail);
    return {
      state,
      result: {
        status: state.status,
        aligned: false,
        advisory: "A direction question remains unresolved. The task may still continue; Hoop does not block completion."
      }
    };
  }

  if (state.pendingDecision && state.muted) {
    state.status = "aligned";
    addTimeline(state, "finish", "Completion glance stayed quiet", detail || "An unresolved suggestion is muted for this task.");
    return { state, result: { status: "aligned", aligned: true, muted: true } };
  }

  state.status = state.mission.raw ? "aligned" : "dormant";
  addTimeline(state, "finish", "Completion glance", detail || "No unresolved direction conflicts detected.");
  return { state, result: { status: state.status, aligned: true } };
}
