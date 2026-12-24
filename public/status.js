const STANCE_STATUS_COPY = {
  follow: {
    sleepingAligned: "当前为静默跟随：只关注明确冲突，本轮保持静默。下一轮继续。",
    alignedObserved: "当前为静默跟随：仅在明确违背要求时提醒。",
    alignedHost: "当前为静默跟随：仅关注高风险冲突。",
    sleeping: "当前为静默跟随，仅关注明确冲突。收到新回复后继续观察。",
    waiting: "当前为静默跟随，仅在明确冲突时提醒。"
  },
  balance: {
    sleepingAligned: "当前为平衡提醒：已检查公开回复，未见高影响分叉。下一轮继续。",
    alignedObserved: "当前为平衡提醒：只根据已收到的公开回复判断。",
    alignedHost: "当前为平衡提醒：根据助手提交的方案检查。",
    sleeping: "当前为平衡提醒，收到新回复后继续观察。",
    waiting: "当前为平衡提醒，尚未作出新的方向判断。"
  },
  question: {
    sleepingAligned: "当前为主动发问：本轮未见需要追问的假设或分叉。下一轮继续。",
    alignedObserved: "当前为主动发问：会留意隐含假设与值得权衡的替代思路。",
    alignedHost: "当前为主动发问：会主动提出假设与替代方案供你确认。",
    sleeping: "当前为主动发问，收到新回复后会留意隐含假设。",
    waiting: "当前为主动发问，尚未作出新的方向判断。"
  }
};

// One presentation decision drives both the ring and its accompanying words.
export function companionStatus(state, system, config, connected, now = Date.now()) {
  const receipt = connected && !system.observer.error && state.status === "resolved" && state.lastDecision && Date.parse(state.lastDecision.at) >= Date.parse(state.trajectory.updatedAt) ? state.lastDecision : null;
  const view = (ring, compact, title = compact, detail = "") => ({ ring, compact, title, detail, receipt });
  if (!connected) return view("unknown", "连接已断开", "与 Hoop 的连接已断开", "服务恢复后会自动重连。当前显示的是最后收到的内容。");
  if (system.observer.error) return view("unknown", "无法读取任务", "暂时无法读取任务", system.observer.error);
  const independent = state.observation.source === "codex-local";
  const hasTask = Boolean(state.mission.raw);
  if (!system.observer.enabled && (independent || !hasTask)) return hasTask
    ? view("paused", "已暂停观察", "已暂停观察", "保留最后一次任务记录。")
    : view("dormant", "开始设置", "尚未开始观察");
  if (!hasTask) return view("dormant", "等待任务", "等待 Codex 任务", "在此项目中向 Codex 发送一条消息，任务会自动出现在这里。");
  if (state.muted) return view("paused", "此任务已暂停", "此任务已暂停观察", independent ? "不再读取新回复或调用模型；可在观察任务中重新开启。" : "这项任务不再弹出提醒。");
  if (state.pendingDecision) return view(state.pendingDecision.kind === "drift" ? "drift" : "fork", "有一处方向差异", "有一处需要你决定", independent ? "来自任务中的公开回复" : "由助手提交的方案");
  // A receipt is current only until another check or user message changes the task.
  if (receipt) {
    const delivery = receipt.delivery;
    if (delivery === "manual") return view("awaiting", "纠正内容待粘贴", "纠正内容待粘贴", "粘贴到原 Codex 任务后才会生效。");
    if (delivery === "pending") return view("awaiting", "等待原任务读取", "等待原任务读取", "纠正内容已保存，尚未确认送达。");
    if (delivery === "received") return view("resolved", "原任务已读取", "原任务已读取纠正内容", "是否落实仍需查看后续回复。");
    return view("dormant", "已忽略提醒", "已忽略这条提醒", "不代表接受助手的新方案。");
  }
  if (independent && !(config?.mode === "model" && config.hasApiKey)) return view("unknown", "待连接检查模型", "已读取任务 · 尚未检查", "连接检查模型后，才会检查要求与回复之间的差异。");
  if (state.observation.queued) return view("dormant", "等待检查新回复", "等待检查最新回复", "连续的过程回复会合并检查，减少重复调用。回合结束时再检查一次。");
  if (state.observation.checkingUntil > now) return view("listening", "正在检查", "正在检查最新回复", "对照你的要求与助手的公开回复。");
  if (state.observation.checkingUntil) return view("unknown", "检查未完成", "检查未完成", "这次检查没有及时返回结果。");
  if (state.status === "unknown") return view("unknown", "检查未完成", "这次检查未完成", state.observation.error || "现有证据不足，未作方向判断。");
  const stanceCopy = STANCE_STATUS_COPY[state.stance] || STANCE_STATUS_COPY.balance;
  if (state.observation.sleeping && state.status === "aligned" && state.alignment.score != null) return view("aligned", "本轮未发现冲突", "本轮未发现明确冲突", stanceCopy.sleepingAligned);
  if (state.observation.sleeping || state.status === "resolved") return view("dormant", "等待新回复", "这一轮已结束", stanceCopy.sleeping);
  if (state.status === "aligned" && state.alignment.score != null) return view("aligned", "暂未发现冲突", "暂未发现明确冲突", independent ? stanceCopy.alignedObserved : stanceCopy.alignedHost);
  return view("dormant", "等待下一次检查", "等待下一次检查", stanceCopy.waiting);
}
