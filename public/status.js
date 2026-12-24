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

export const ECLIPSE_HUD_SPECS = Object.freeze({
  idle: Object.freeze({ mode: "idle", width: 56, height: 56, radius: 28, label: "", orbSize: 56 }),
  thinking: Object.freeze({ mode: "thinking", width: 146, height: 48, radius: 24, label: "感知中", orbSize: 48 }),
  drift: Object.freeze({ mode: "drift", width: 408, height: 92, radius: 24, label: "偏航提醒", orbSize: 56 }),
  "drift-input": Object.freeze({ mode: "drift-input", width: 408, height: 50, radius: 25, label: "", orbSize: 50 }),
  resolved: Object.freeze({ mode: "resolved", width: 162, height: 48, radius: 24, label: "已归位", orbSize: 48 })
});

// Maps companion presentation state + interaction flags to Stream A3 optical HUD geometry.
export function eclipseHudSpec(status, options = {}) {
  const ring = typeof status === "string" ? status : status?.ring || "dormant";
  const { expanded = false, activePanel = "", inputOpen = false, setup = false } = options;
  if (activePanel) return { mode: "panel", width: 408, height: null, radius: 24, label: "", orbSize: 48, compact: false };
  if (expanded) return { mode: setup ? "setup" : "expanded", width: 408, height: null, radius: 24, label: "", orbSize: 48, compact: false };
  if (inputOpen && (ring === "drift" || ring === "fork")) return { ...ECLIPSE_HUD_SPECS["drift-input"], compact: true };
  if (ring === "drift" || ring === "fork") return { ...ECLIPSE_HUD_SPECS.drift, compact: true };
  if (ring === "listening") return { ...ECLIPSE_HUD_SPECS.thinking, compact: true };
  if (ring === "resolved" || ring === "awaiting") return { ...ECLIPSE_HUD_SPECS.resolved, compact: true };
  return { ...ECLIPSE_HUD_SPECS.idle, compact: true };
}

