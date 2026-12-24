import { addRule, addTimeline } from "./state.mjs";
import { createHash } from "node:crypto";
import { clamp, cleanText, makeId, nowIso, unique } from "./utils.mjs";

function containsCjk(text) {
  return /[\u3400-\u9fff]/.test(String(text || ""));
}

export function assessDirection(state, proposal = {}, analysis = {}) {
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
    return { state, result: { status: "unknown", score: null, reasons: ["No proposed direction was provided."] } };
  }

  const useChinese = containsCjk(`${state.mission.raw} ${direction} ${why}`);
  const analyzedStatus = ["aligned", "fork", "drift"].includes(analysis.status) ? analysis.status : "unknown";
  const reasons = analysis.reason ? [cleanText(analysis.reason, 260)] : [];
  const score = analyzedStatus === "unknown" ? null : clamp(Number(analysis.score ?? (analyzedStatus === "aligned" ? 0.92 : 0.55)));
  const signature = createHash("sha256").update(`${state.mission.raw}|${direction}`.toLowerCase()).digest("hex");
  const suppressed = state.suppressed.includes(signature);
  const status = suppressed ? "resolved" : analyzedStatus;
  const detectedStatus = analyzedStatus;

  state.trajectory = {
    summary: direction,
    rationale: why,
    impact,
    reversibility,
    updatedAt: nowIso()
  };
  state.alignment = { score: suppressed ? null : score, reasons: unique(reasons) };
  state.status = status;
  state.observation.error = analysis.error || "";

  // An unanswered question stays attached to its evidence until the human resolves it.
  if (state.pendingDecision) {
    state.status = state.pendingDecision.kind;
    return { state, result: { status: state.status, pendingDecision: state.pendingDecision, advisory: true } };
  }

  if (["fork", "drift"].includes(status) && !state.muted) {
    state.pendingDecision = {
      id: makeId("decision"),
      signature,
      kind: status,
      title: useChinese
        ? (status === "drift" ? "这个方向可能正在偏离" : "出现了一个值得注意的方向分叉")
        : (status === "drift" ? "This may be moving away" : "A different direction is forming"),
      humanDirection: cleanText(analysis.humanSummary, 220) || cleanText(state.mission.summary || state.mission.constraints[0] || state.mission.raw, 220),
      agentDirection: cleanText(analysis.agentSummary, 220) || cleanText(direction, 220),
      why: why || reasons[0] || "This direction could materially change the result.",
      reasons: unique(reasons),
      impact,
      reversibility,
      alternatives,
      createdAt: nowIso()
    };
    state.pendingDecision.evidence = analysis.evidence || [];
    state.pendingDecision.instructions = decisionInstructions(state.pendingDecision, {
      stay: analysis.stayInstruction,
      compare: analysis.compareInstruction
    });
    addTimeline(state, status, status === "drift" ? "Possible drift noticed" : "Meaningful fork noticed", direction, { score });
  } else {
    if (state.muted && ["fork", "drift"].includes(status)) { state.status = "resolved"; state.alignment.score = null; }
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
      score: state.alignment.score,
      reasons: unique(reasons),
      pendingDecision: state.pendingDecision,
      analyzer: analysis.source || "host-assisted",
      confidence: Number(analysis.confidence ?? 0),
      advisory: true,
      muted: state.muted
    }
  };
}

const INVALID_DRAFT_PLACEHOLDERS = new Set(["none", "n/a", "na", "null", "undefined", "-", "无", "暂无"]);
const GENERIC_WHY = "This direction could materially change the result.";

function validDraft(value) {
  if (typeof value !== "string") return "";
  const cleaned = cleanText(value, 360);
  if (!cleaned) return "";
  if (INVALID_DRAFT_PLACEHOLDERS.has(cleaned.toLowerCase())) return "";
  const minLength = containsCjk(cleaned) ? 4 : 8;
  return cleaned.length >= minLength ? cleaned : "";
}

function clipSnippet(value, max) {
  const cleaned = cleanText(value, max + 20).replace(/[。！？.!?；;：:]+$/g, "").trim();
  if (!cleaned) return "";
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function capFallback(text, max = 240) {
  const cleaned = cleanText(text, max + 40);
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

function fallbackStayInstruction(pending, zh) {
  const human = clipSnippet(pending?.humanDirection, zh ? 64 : 76);
  const agent = clipSnippet(pending?.agentDirection, zh ? 64 : 76);
  if (zh) {
    if (human && agent) return capFallback(`请保持原方向，按「${human}」来推进，不要转向「${agent}」，先调整方案再继续。`);
    if (human) return capFallback(`请保持原方向，按「${human}」来推进，先调整当前方案再继续。`);
    if (agent) return capFallback(`请不要继续「${agent}」，回到我最初的要求调整方案。`);
    return "请回到我最初的要求，先调整当前方案再继续。";
  }
  if (human && agent) return capFallback(`Stick to my original direction: "${human}". Revise the plan instead of "${agent}".`);
  if (human) return capFallback(`Stick to my original direction: "${human}". Revise the current plan before continuing.`);
  if (agent) return capFallback(`Do not proceed with "${agent}". Revise the plan to match my original request.`);
  return "Stick to my original request and revise the current approach before continuing.";
}

function fallbackCompareInstruction(pending, zh) {
  const human = clipSnippet(pending?.humanDirection, zh ? 54 : 64);
  const agent = clipSnippet(pending?.agentDirection, zh ? 54 : 64);
  const rawReason = pending?.reasons?.[0] || (pending?.why !== GENERIC_WHY ? pending?.why : "");
  const reason = clipSnippet(rawReason, zh ? 48 : 60);
  if (zh) {
    if (human && agent && reason && reason !== human && reason !== agent) {
      const withReason = `先暂停实现，针对「${reason}」对比一下「${human}」和「${agent}」的利弊与影响，等我确认后再继续。`;
      if (withReason.length <= 240) return withReason;
    }
    if (human && agent) return capFallback(`先暂停实现，对比一下「${human}」和「${agent}」的利弊与影响，等我确认后再继续。`);
    if (reason) return capFallback(`先暂停实现，针对「${reason}」对比原方案与当前方案的利弊与影响，等我确认后再继续。`);
    return "先暂停实现，对比原方案和当前方案的利弊与影响，等我决定后再继续。";
  }
  if (human && agent && reason && reason !== human && reason !== agent) {
    const withReason = `Pause implementation and compare "${human}" vs. "${agent}" (${reason}) so I can decide.`;
    if (withReason.length <= 240) return withReason;
  }
  if (human && agent) return capFallback(`Pause implementation and compare "${human}" against "${agent}" on trade-offs and impact so I can decide.`);
  if (reason) return capFallback(`Pause implementation and compare the original direction with the current plan (${reason}) so I can decide.`);
  return "Pause implementation and compare the original direction with the current approach on trade-offs so I can decide.";
}

export function decisionInstructions(pending, drafts = {}) {
  const zh = containsCjk(`${pending?.humanDirection || ""} ${pending?.agentDirection || ""} ${pending?.reasons?.[0] || ""} ${pending?.why || ""}`);
  const stayDraft = validDraft(drafts?.stay ?? drafts?.stayInstruction);
  const compareDraft = validDraft(drafts?.compare ?? drafts?.compareInstruction);
  return {
    stay: stayDraft || fallbackStayInstruction(pending, zh),
    compare: compareDraft || fallbackCompareInstruction(pending, zh)
  };
}

export function recordDecision(state, action, note = "", options = {}) {
  const pending = state.pendingDecision;
  const normalized = String(action || "").toLowerCase();
  if (!pending) return { state, result: { ok: false, message: "这条提醒已处理。" } };
  if (options.decisionId && options.decisionId !== pending.id) return { state, result: { ok: false, message: "这条提醒已经更新，请查看当前内容。" } };
  if (!["stay", "compare", "ignore"].includes(normalized)) return { state, result: { ok: false, message: "请选择保持原方向、比较或忽略。" } };
  const customNote = String(note || "").trim();
  const guidance = normalized === "ignore" ? "" : (customNote || String(pending.instructions?.[normalized] || decisionInstructions(pending)[normalized]).trim());
  if (guidance.length > 4000) return { state, result: { ok: false, message: "纠正内容请控制在 4000 字以内。" } };
  if (normalized === "stay" && options.retainRule === true) addRule(state, note || pending.humanDirection, "human-decision");
  if (normalized === "ignore") state.suppressed = unique([...state.suppressed, pending.signature]).slice(-40);
  state.status = "resolved";
  state.pendingDecision = null;
  state.alignment = { score: null, reasons: [] };
  state.lastDecision = {
    id: makeId("response"), decisionId: pending.id, action: normalized, guidance,
    delivery: normalized === "ignore" ? "not-required" : state.observation.source === "codex-local" ? "manual" : "pending",
    at: nowIso()
  };
  addTimeline(state, "decision", { stay: "Human direction retained", compare: "Comparison requested", ignore: "Concern ignored" }[normalized], guidance);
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
    state.status = state.mission.raw ? "resolved" : "dormant";
    addTimeline(state, "finish", "Completion glance stayed quiet", detail || "An unresolved suggestion is muted for this task.");
    return { state, result: { status: state.status, aligned: null, muted: true } };
  }

  state.status = state.mission.raw ? "resolved" : "dormant";
  addTimeline(state, "finish", "Completion glance", detail || "No unresolved direction conflicts detected.");
  return { state, result: { status: state.status, aligned: state.alignment.score == null ? null : state.alignment.score >= 0.8 } };
}
