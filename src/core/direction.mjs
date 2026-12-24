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
        ? (status === "drift" ? "方向有点偏了" : "这里有个方向分叉")
        : (status === "drift" ? "Drifting from your direction" : "Direction fork"),
      humanDirection: cleanText(analysis.humanSummary, analysis.evidence?.length ? 800 : 220) || state.mission.summary || state.mission.constraints[0] || state.mission.raw,
      agentDirection: cleanText(analysis.agentSummary, analysis.evidence?.length ? 800 : 220) || direction,
      why: why || reasons[0] || "This direction could materially change the result.",
      reasons: unique(reasons),
      impact,
      reversibility,
      alternatives,
      createdAt: nowIso()
    };
    state.pendingDecision.evidence = analysis.evidence || [];
    state.pendingDecision.instructions = decisionInstructions(state.pendingDecision);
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

function condensePhrase(text, max = 140) {
  const cleaned = cleanText(text, max + 20)
    .replace(/^[“”"'「」]+|[“”"'「」]+$/g, "")
    .replace(/[。！？.!;；]+$/g, "")
    .trim();
  if (cleaned.length <= max) return cleaned;
  const sentence = cleaned.slice(0, max);
  const cut = Math.max(sentence.lastIndexOf("。"), sentence.lastIndexOf("；"), sentence.lastIndexOf(". "), sentence.lastIndexOf(", "));
  return (cut > max * 0.45 ? sentence.slice(0, cut) : sentence.trim()).replace(/[。！？.!;；,，]+$/g, "") + "…";
}

export function decisionInstructions(pending) {
  const human = condensePhrase(pending.humanDirection, 140);
  const agent = condensePhrase(pending.agentDirection, 140);
  const zh = containsCjk(`${human} ${agent}`);
  if (zh) {
    return {
      stay: `先停一下，还是按我原来的方向来：${human}。先不要走「${agent}」这个方案，按原要求继续。`,
      compare: `先别动手改，帮我对比一下这两种做法的利弊再决定：\n1. 原方向：${human}\n2. 你现在的方案：${agent}`
    };
  }
  return {
    stay: `Hold on—let's stick to my original direction: ${human}. Please don't go with "${agent}"; stay on the original plan.`,
    compare: `Pause before implementing—please compare the trade-offs of both options so I can choose:\n1. Original direction: ${human}\n2. Current proposal: ${agent}`
  };
}

export function recordDecision(state, action, note = "", options = {}) {
  const pending = state.pendingDecision;
  const normalized = String(action || "").toLowerCase();
  if (!pending) return { state, result: { ok: false, message: "这条提醒已处理。" } };
  if (options.decisionId && options.decisionId !== pending.id) return { state, result: { ok: false, message: "这条提醒已经更新，请查看当前内容。" } };
  if (!["stay", "compare", "ignore"].includes(normalized)) return { state, result: { ok: false, message: "请选择保持原方向、比较或忽略。" } };
  const guidance = normalized === "ignore" ? "" : String(note || pending.instructions?.[normalized] || decisionInstructions(pending)[normalized]).trim();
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
