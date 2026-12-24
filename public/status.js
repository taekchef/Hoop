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

// Single source of truth for the #startObserver button state and label.
export function startObserverState(system, config, options = {}) {
  const available = Boolean(system?.observer?.available);
  if (!available) {
    return {
      disabled: true,
      label: "未找到本机 Codex 任务目录",
      hint: "在 Codex 中打开任意任务后即可开始观察，或先点击上方体验示例。"
    };
  }
  if (options.busy) {
    return { disabled: true, label: "正在验证连接…", hint: "" };
  }
  if (system?.project?.needsSelection) {
    return { disabled: false, label: "选择工作项目", hint: "" };
  }
  const modeled = config?.mode === "model" && Boolean(config?.hasApiKey);
  const hasInlineKey = Boolean(String(options.inlineKey || "").trim());
  if (modeled && !hasInlineKey) {
    return { disabled: false, label: "开始观察此项目", hint: "" };
  }
  return { disabled: false, label: "连接模型并开始", hint: "" };
}

export const DEMO_SAMPLE = Object.freeze({
  title: "修复文档搜索",
  hostLabel: "Codex",
  difference: "你要求保持布局，Codex 准备重新设计页面。",
  humanDirection: "只修复搜索问题，不要改页面布局。",
  agentDirection: "我会重新设计整个页面，再调整搜索功能。",
  guidance: Object.freeze({
    stay: "请只修复搜索问题，保持页面布局。不要重新设计整个页面。",
    compare: "请先比较这两个方案的影响，再由我决定。\n原要求：只修复搜索问题，不要改页面布局。\n当前方案：重新设计整个页面，再调整搜索功能。"
  })
});

export function createDemoState() {
  return { active: false, phase: "idle", origin: "setup", receipt: null };
}

export function startDemoState(origin = "setup") {
  return { active: true, phase: "aligned", origin, receipt: null };
}

export function advanceDemoToFork(demo) {
  if (!demo?.active || demo.phase !== "aligned") return demo;
  return { ...demo, phase: "fork" };
}

export function resolveDemoDecision(demo, action, copied = false) {
  if (!demo?.active) return demo;
  if (action === "ignore") return createDemoState();
  const isCompare = action === "compare";
  const guidance = isCompare ? DEMO_SAMPLE.guidance.compare : DEMO_SAMPLE.guidance.stay;
  return {
    ...demo,
    phase: "resolved",
    receipt: {
      action: isCompare ? "compare" : "stay",
      title: copied ? "示例纠正内容已复制" : "示例纠正内容已就绪",
      detail: copied
        ? "实际使用时，把纠正粘贴回原 Codex 任务。当前为本地示例，未写入 .hoop 文件。"
        : "实际使用时，复制下方文字并粘贴回原 Codex 任务。当前为本地示例，未写入 .hoop 文件。",
      guidance
    }
  };
}

export function exitDemoState() {
  return createDemoState();
}
