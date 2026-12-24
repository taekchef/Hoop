export const DEFAULT_STANCE = "balance";
export const STANCES = ["follow", "balance", "question"];

export const STANCE_POLICIES = {
  follow: {
    id: "follow",
    promptGuidance:
      "Reminder style is follow: stay quiet during routine exploration, minor choices, and reversible trade-offs. Only raise drift or fork for a high-impact, clear contradiction with explicit human instructions/constraints or a hard-to-reverse high-impact drift; otherwise return aligned.",
    allowedStatuses: ["drift", "fork"],
    gating: {
      minConfidence: 0.88,
      allowedImpacts: ["high"]
    },
    matchesModelResult(result = {}) {
      if (!["drift", "fork"].includes(result.status)) return false;
      return result.impact === "high" && Number(result.confidence) >= 0.88;
    },
    matchesHostAssisted({ impact = "medium", reversibility = "easy" } = {}) {
      return impact === "high" && reversibility === "hard";
    },
    copy: {
      titles: {
        zh: {
          drift: "检测到与既定要求冲突",
          fork: "这一改动与原要求冲突"
        },
        en: {
          drift: "This conflicts with your explicit direction",
          fork: "This breaks from your stated constraint"
        }
      },
      instructions: {
        zh: {
          stay: (human, agent) => `请严格按原要求执行：${human}\n不要偏离到：${agent}`,
          compare: (human, agent) => `这个改动与原要求有冲突，请先简明对比两种做法的取舍，再由我决定。\n原要求：${human}\n当前方案：${agent}`
        },
        en: {
          stay: (human, agent) => `Stick strictly to my explicit requirement: ${human}\nDo not switch to: ${agent}`,
          compare: (human, agent) => `This conflicts with my requirement. Briefly compare the trade-offs and let me decide.\nOriginal request: ${human}\nCurrent approach: ${agent}`
        }
      }
    }
  },
  balance: {
    id: "balance",
    promptGuidance:
      "Reminder style is balance: surface high-impact direction forks, clear contradictions/drift, and key product-taste trade-offs. Stay silent on routine implementation details.",
    allowedStatuses: ["drift", "fork"],
    gating: {
      minConfidence: 0.78,
      allowedImpacts: ["high"],
      mediumDriftMinConfidence: 0.85
    },
    matchesModelResult(result = {}) {
      if (!["drift", "fork"].includes(result.status)) return false;
      const confidence = Number(result.confidence);
      if (result.impact === "high" && confidence >= 0.78) return true;
      if (result.status === "drift" && result.impact === "medium" && confidence >= 0.85) return true;
      return false;
    },
    matchesHostAssisted({ impact = "medium", reversibility = "easy", alternatives = [] } = {}) {
      return impact === "high" && (reversibility === "hard" || alternatives.length >= 2);
    },
    copy: {
      titles: {
        zh: {
          drift: "这个方向可能正在偏离",
          fork: "出现了一个值得注意的方向分叉"
        },
        en: {
          drift: "This may be moving away",
          fork: "A different direction is forming"
        }
      },
      instructions: {
        zh: {
          stay: (human, agent) => `请按原要求继续：${human}\n不要采用这个方案：${agent}`,
          compare: (human, agent) => `请先比较这两个方案的影响，再由我决定。\n原要求：${human}\n当前方案：${agent}`
        },
        en: {
          stay: (human, agent) => `Follow my original request: ${human}\nDo not proceed with this approach: ${agent}`,
          compare: (human, agent) => `Compare these approaches and let me decide.\nOriginal request: ${human}\nCurrent approach: ${agent}`
        }
      }
    }
  },
  question: {
    id: "question",
    promptGuidance:
      "Reminder style is question: in addition to clear drift and high-impact forks, surface unstated assumptions and meaningful medium-impact alternatives as a fork so the user can align early.",
    allowedStatuses: ["drift", "fork"],
    gating: {
      minConfidence: 0.65,
      allowedImpacts: ["high", "medium"]
    },
    matchesModelResult(result = {}) {
      if (!["drift", "fork"].includes(result.status)) return false;
      return (result.impact === "high" || result.impact === "medium") && Number(result.confidence) >= 0.65;
    },
    matchesHostAssisted({ impact = "medium", reversibility = "easy", alternatives = [] } = {}) {
      return impact === "high" || (impact === "medium" && (reversibility !== "easy" || alternatives.length >= 2));
    },
    copy: {
      titles: {
        zh: {
          drift: "这里有个假设值得先确认",
          fork: "有另一种思路值得先聊一下"
        },
        en: {
          drift: "An assumption here is worth checking",
          fork: "There's an alternative framing worth checking"
        }
      },
      instructions: {
        zh: {
          stay: (human, agent) => `先按我原来的思路推进：${human}\n关于「${agent}」这个方向暂不采用。`,
          compare: (human, agent) => `先别急着定下来，帮我拆解一下这两种思路背后的前提和取舍：\n原方向：${human}\n另一种做法：${agent}`
        },
        en: {
          stay: (human, agent) => `Let's stay with my original framing for now: ${human}\nHold off on: ${agent}`,
          compare: (human, agent) => `Before committing, walk me through the assumptions and trade-offs between these two framings:\nOriginal direction: ${human}\nAlternative approach: ${agent}`
        }
      }
    }
  }
};

export function normalizeStance(stance) {
  return STANCES.includes(stance) ? stance : DEFAULT_STANCE;
}

export function getStancePolicy(stance) {
  return STANCE_POLICIES[normalizeStance(stance)];
}

export function meetsStanceThreshold(stance, result) {
  return getStancePolicy(stance).matchesModelResult(result);
}

export function hostAssistedMatchesStance(stance, proposal = {}) {
  const impact = proposal.impact || "medium";
  const reversibility = proposal.reversibility || "easy";
  const alternatives = Array.isArray(proposal.alternatives) ? proposal.alternatives.filter(Boolean) : [];
  return getStancePolicy(stance).matchesHostAssisted({ impact, reversibility, alternatives });
}
