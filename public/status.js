// One presentation decision drives both the ring and its accompanying words.
export function receiptCopy(delivery) {
  if (delivery === "manual") return { ring: "awaiting", compact: "纠正内容待粘贴", title: "纠正内容已保存", detail: "粘贴到原 Codex 任务后才会生效。" };
  if (delivery === "pending") return { ring: "awaiting", compact: "等助手读取", title: "已记下，等助手读取", detail: "助手下次同步时会拿到这条纠偏。" };
  if (delivery === "received") return { ring: "resolved", compact: "助手已收到", title: "助手已收到纠偏", detail: "你确认的原话已交给助手，接下来看它的后续回复就行。" };
  return { ring: "dormant", compact: "已跳过提醒", title: "这条先跳过", detail: "继续按当前节奏走，不打断你。" };
}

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
    const copy = receiptCopy(receipt.delivery);
    return view(copy.ring, copy.compact, copy.title, copy.detail);
  }
  if (independent && !(config?.mode === "model" && config.hasApiKey)) return view("unknown", "待连接检查模型", "已读取任务 · 尚未检查", "连接检查模型后，才会检查要求与回复之间的差异。");
  if (state.observation.queued) return view("dormant", "等待检查新回复", "等待检查最新回复", "连续的过程回复会合并检查，减少重复调用。回合结束时再检查一次。");
  if (state.observation.checkingUntil > now) return view("listening", "正在检查", "正在检查最新回复", "对照你的要求与助手的公开回复。");
  if (state.observation.checkingUntil) return view("unknown", "检查未完成", "检查未完成", "这次检查没有及时返回结果。");
  if (state.status === "unknown") return view("unknown", "暂时没看清", "这次暂时没看清", state.observation.error || "信息还不够完整，等下一轮回复再看。");
  if (state.observation.sleeping && state.status === "aligned" && state.alignment.score != null) return view("aligned", "本轮方向一致", "本轮方向一致", "这轮走得挺稳，下一轮继续盯着。");
  if (state.observation.sleeping || state.status === "resolved") return view("dormant", "等待新回复", "这一轮已结束", "收到新回复后继续观察。");
  if (state.status === "aligned" && state.alignment.score != null) return view("aligned", "方向一致", "方向一致", independent ? "助手当前思路和你的要求对得上。" : "助手提交的方案和你的目标一致。");
  return view("dormant", "等待下一次检查", "等待下一次检查", "尚未作出新的方向判断。");
}
