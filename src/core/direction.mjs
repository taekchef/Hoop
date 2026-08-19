import { addRule, addTimeline } from "./state.mjs";
import { clamp, cleanText, makeId, nowIso, unique } from "./utils.mjs";

const CONFLICT_RULES = [
  {
    name: "peer-level versus separate subsystem",
    mission: ["peer-level", "peer level", "same level", "normal notebook", "like other notes", "existing note model", "平级", "同级", "同一层级", "同一层", "普通笔记", "跟其他笔记一样", "和其他笔记一样", "现有笔记模型"],
    direction: ["separate", "dedicated", "specialized", "independent", "subsystem", "own navigation", "own ordering", "new hierarchy", "单独", "独立", "专门", "专用", "子系统", "自己的导航", "独立导航", "自己的排序", "独立排序", "新层级", "额外层级"],
    reason: "The proposed path introduces a separate system while the human direction asks to preserve the existing peer-level model.",
    reasonZh: "当前方案正在引入一套独立系统，但你的方向要求它继续沿用现有的平级模型。"
  },
  {
    name: "reuse versus replacement",
    mission: ["reuse", "existing", "preserve", "keep", "复用", "现有", "保留", "保持", "沿用"],
    direction: ["replace", "rewrite", "new model", "new store", "new system", "from scratch", "替换", "重写", "新模型", "新存储", "新系统", "从头", "重新做一套"],
    reason: "The proposed path replaces an existing structure that the human direction appears to preserve or reuse.",
    reasonZh: "当前方案正在替换一套你原本希望保留或复用的现有结构。"
  },
  {
    name: "lightweight versus heavy workflow",
    mission: ["light", "lightweight", "simple", "quiet", "not too heavy", "as light as possible", "轻量", "尽量轻", "不要太重", "简单", "安静", "克制"],
    direction: ["dashboard", "control center", "approval workflow", "multi-step approval", "mandatory review", "project management board", "仪表盘", "控制中心", "审批流程", "多步审批", "强制审核", "项目管理看板"],
    reason: "The proposed path adds a heavier workflow than the human direction calls for.",
    reasonZh: "当前方案增加了比你的轻量目标更重的工作流。"
  },
  {
    name: "advisory versus blocking",
    mission: ["non-blocking", "suggest", "not restrict", "no restriction", "stay silent", "never force", "非阻塞", "建议", "不要限制", "不限制", "保持安静", "不要强制", "不强制"],
    direction: ["block", "require approval", "mandatory", "prevent execution", "gate every", "approval for every", "阻塞", "必须批准", "强制", "阻止执行", "每一步审批", "全部审批"],
    reason: "The proposed path adds mandatory control where the human direction asks for advisory, non-blocking guidance.",
    reasonZh: "当前方案加入了强制控制，但你的方向是非阻塞、以建议为主。"
  },
  {
    name: "integration versus replacement",
    mission: ["integrate", "inside codex", "inside claude", "existing coding agent", "not replace", "集成", "嵌入", "接入", "在 codex 里", "在 claude 里", "现有 coding agent", "不替代"],
    direction: ["replace codex", "new coding agent", "new chat interface", "wrapper as the only entry", "switch away", "替代 codex", "新的 coding agent", "新的聊天界面", "只能从 hoop 进入", "离开原有"],
    reason: "The proposed path replaces the existing agent instead of integrating with it.",
    reasonZh: "当前方案正在替代原有 Agent，而不是接入其中。"
  }
];

function includesAny(haystack, needles) {
  return needles.some((needle) => haystack.includes(needle));
}

function containsCjk(text) {
  return /[\u3400-\u9fff]/.test(String(text || ""));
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
  for (const match of missionText.matchAll(/(?:不要|不能|不应|避免|绝不)([^，。！？；\n]{2,60})/g)) {
    const useful = cleanText(match[1], 80).split(/(?:以及|并且|但是|因为|同时|而是)/)[0].trim();
    if (useful.length >= 2) phrases.push(useful);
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
  const useChinese = containsCjk(missionText) || containsCjk(directionText);
  const reasons = [];

  for (const rule of CONFLICT_RULES) {
    if (includesAny(missionText, rule.mission) && includesAny(directionText, rule.direction)) {
      reasons.push(useChinese ? rule.reasonZh : rule.reason);
    }
  }

  // Direct negative constraints are a fallback for cases not already covered by a
  // product-level conflict rule. Avoid counting the same structural conflict twice.
  if (reasons.length === 0) {
    for (const forbidden of extractForbiddenPhrases(missionText)) {
      const importantTokens = forbidden.split(/\s+/).filter((token) => token.length > 3).slice(0, 4);
      if (importantTokens.length && importantTokens.every((token) => directionText.includes(token))) {
        reasons.push(useChinese
          ? `当前方案似乎重新引入了你明确排除的内容：“${forbidden}”。`
          : `The proposed direction appears to reintroduce something the human explicitly excluded: “${forbidden}”.`);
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
      title: useChinese
        ? (status === "drift" ? "这个方向可能正在偏离" : "出现了一个值得注意的方向分叉")
        : (status === "drift" ? "This may be moving away" : "A different direction is forming"),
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
  const useChinese = containsCjk(`${pending?.humanDirection || ""} ${pending?.agentDirection || ""} ${note || ""}`);
  let guidance = "";

  if (!pending) {
    return { state, result: { ok: false, message: "There is no unresolved Hoop decision." } };
  }

  if (normalized === "stay") {
    const rule = cleanText(note || pending.humanDirection || state.mission.summary, 280);
    addRule(state, rule, "human-decision");
    guidance = useChinese
      ? [
          `保持用户方向：${pending.humanDirection}`,
          `修改当前方案，不要继续朝这个方向推进：${pending.agentDirection}`,
          pending.reasons[0] ? `原因：${pending.reasons[0]}` : "保持改动轻量，并与现有意图一致。"
        ].join("\n")
      : [
          `Stay with the human direction: ${pending.humanDirection}`,
          `Revise the current approach so it does not continue toward: ${pending.agentDirection}`,
          pending.reasons[0] ? `Reason: ${pending.reasons[0]}` : "Keep the change lightweight and consistent with the existing intent."
        ].join("\n");
    state.status = "resolved";
    addTimeline(state, "decision", "Human direction retained", rule);
    state.pendingDecision = null;
  } else if (normalized === "compare") {
    guidance = useChinese
      ? [
          "先短暂停止实现，对比这两个方向。",
          `用户方向：${pending.humanDirection}`,
          `当前方案：${pending.agentDirection}`,
          "说明两者对用户体验和架构的影响、可逆性，以及能区分它们的最小实验。不要替用户作最终选择。"
        ].join("\n")
      : [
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
    guidance = useChinese
      ? "继续当前方向。Hoop 在本次任务中不会再次提示同一个问题。"
      : "Continue with the current direction. Hoop will not raise this same concern again during this task.";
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
    state.status = state.mission.raw ? "resolved" : "dormant";
    addTimeline(state, "finish", "Completion glance stayed quiet", detail || "An unresolved suggestion is muted for this task.");
    return { state, result: { status: state.status, aligned: true, muted: true } };
  }

  state.status = state.mission.raw ? "resolved" : "dormant";
  addTimeline(state, "finish", "Completion glance", detail || "No unresolved direction conflicts detected.");
  return { state, result: { status: state.status, aligned: true } };
}
