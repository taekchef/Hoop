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
  if (state.observation.sleeping && state.status === "aligned" && state.alignment.score != null) return view("aligned", "本轮未发现冲突", "本轮未发现明确冲突", "已检查收到的公开回复。下一轮开始后继续检查。");
  if (state.observation.sleeping || state.status === "resolved") return view("dormant", "等待新回复", "这一轮已结束", "收到新回复后继续观察。");
  if (state.status === "aligned" && state.alignment.score != null) return view("aligned", "暂未发现冲突", "暂未发现明确冲突", independent ? "只根据已收到的公开回复判断。" : "根据助手提交的方案检查。");
  return view("dormant", "等待下一次检查", "等待下一次检查", "尚未作出新的方向判断。");
}

// Stream A2: Magnetic Dual-Arc Tension Bridge optical HUD geometry specs.
export const HUD_SPECS = Object.freeze({
  idle: Object.freeze({ width: 68, height: 38, radius: 19 }),
  thinking: Object.freeze({ width: 148, height: 42, radius: 21 }),
  drift: Object.freeze({ width: 404, height: 92, radius: 22 }),
  "drift-input": Object.freeze({ width: 404, height: 48, radius: 24 }),
  resolved: Object.freeze({ width: 164, height: 42, radius: 21 }),
  compare: Object.freeze({ width: 404, height: 268, radius: 22 }),
  setup: Object.freeze({ width: 384, height: 360, radius: 22 }),
  panel: Object.freeze({ width: 384, height: 420, radius: 22 }),
  expanded: Object.freeze({ width: 384, height: 300, radius: 22 })
});

export function resolveHudMode(status, ui = {}) {
  const {
    activePanel = "",
    expanded = false,
    inputMode = false,
    compareMode = false,
    setupVisible = false,
    resolvedFlash = false
  } = ui;

  if (activePanel) return { mode: "panel", spec: HUD_SPECS.panel };
  if (setupVisible && expanded) return { mode: "setup", spec: HUD_SPECS.setup };

  const attention = status && (status.ring === "drift" || status.ring === "fork");
  if (attention) {
    if (inputMode) return { mode: "drift-input", spec: HUD_SPECS["drift-input"] };
    if (compareMode) return { mode: "compare", spec: HUD_SPECS.compare };
    return { mode: "drift", spec: HUD_SPECS.drift };
  }

  if (expanded) return { mode: "expanded", spec: HUD_SPECS.expanded };
  if (resolvedFlash || status?.ring === "resolved") return { mode: "resolved", spec: HUD_SPECS.resolved };
  if (status?.ring === "listening") return { mode: "thinking", spec: HUD_SPECS.thinking };
  return { mode: "idle", spec: HUD_SPECS.idle };
}

