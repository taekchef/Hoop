// One presentation decision drives both the ring and its accompanying words.
export function companionStatus(state, system, config, connected, now = Date.now()) {
  const receipt = connected && !system.observer.error && state.status === "resolved" && state.lastDecision && Date.parse(state.lastDecision.at) >= Date.parse(state.trajectory.updatedAt) ? state.lastDecision : null;
  const view = (ring, compact, title = compact, detail = "") => ({ ring, compact, title, detail, receipt });
  if (!connected) return view("unknown", "连接断开", "和 Hoop 断开了", "服务恢复后会自动重连。");
  if (system.observer.error) return view("unknown", "读不到任务", "暂时读不到任务", system.observer.error);
  const independent = state.observation.source === "codex-local";
  const hasTask = Boolean(state.mission.raw);
  if (!system.observer.enabled && (independent || !hasTask)) return hasTask
    ? view("paused", "已暂停", "已暂停观察", "之前的记录还留着。")
    : view("dormant", "开始设置", "还没开始观察");
  if (!hasTask) return view("dormant", "等待任务", "等 Codex 开始", "在这个项目里给 Codex 发条消息，这里就会自动跟上。");
  if (state.muted) return view("paused", "任务已暂停", "这条任务已暂停", independent ? "不会再检查新回复，随时可以在任务列表里恢复。" : "这条任务暂时不再提醒。");
  if (state.pendingDecision) return view(state.pendingDecision.kind === "drift" ? "drift" : "fork", "方向有分歧", "这里需要你拍板", independent ? "刚从回复里发现方向不太一致" : "助手提了一个新方向");
  // A receipt is current only until another check or user message changes the task.
  if (receipt) {
    const delivery = receipt.delivery;
    if (delivery === "manual") return view("awaiting", "待粘贴到 Codex", "已复制，去粘贴吧", "粘贴发给原来的 Codex 任务就能生效。");
    if (delivery === "pending") return view("awaiting", "等助手收到", "等原任务接收", "已经发过去了，等助手读取。");
    if (delivery === "received") return view("resolved", "助手已收到", "原任务已收到", "留意一下接下来的回复有没有按新方向走。");
    return view("dormant", "已忽略", "这次先忽略了", "有需要随时再调整方向。");
  }
  if (independent && !(config?.mode === "model" && config.hasApiKey)) return view("unknown", "还没连模型", "已看到任务，还没连模型", "连上检查模型后就能帮你盯着方向。");
  if (state.observation.queued) return view("dormant", "等这轮说完", "等助手说完再一起看", "连续的过程回复会合并检查，省着点用。");
  if (state.observation.checkingUntil > now) return view("listening", "正在看", "正在核对方向", "看看助手的回复有没有跑偏。");
  if (state.observation.checkingUntil) return view("unknown", "这次没查成", "这次没来得及查完", "响应超时了，可以点一下重试。");
  if (state.status === "unknown") return view("unknown", "这次没查成", "这次没法判断", state.observation.error || "上下文还不够，先继续观察。");
  if (state.observation.sleeping && state.status === "aligned" && state.alignment.score != null) return view("aligned", "方向一致", "这轮方向没问题", "下一轮开始后会继续盯着。");
  if (state.observation.sleeping || state.status === "resolved") return view("dormant", "等待新消息", "这轮结束了", "有新回复时再继续看。");
  if (state.status === "aligned" && state.alignment.score != null) return view("aligned", "方向一致", "目前方向一致", "继续照常推进就好。");
  return view("dormant", "正在观察", "正在安静观察", "有新回复时会自动帮你看方向。");
}
