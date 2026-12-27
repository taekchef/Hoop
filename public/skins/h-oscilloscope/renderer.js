function waveformForState(ring) {
  if (ring === "drift" || ring === "fork") {
    return {
      path: "M0 14 H48 L56 4 L64 24 L72 14 H136 L144 6 L152 22 L160 14 H232 L240 3 L248 25 L256 14 H320",
      stroke: "#ffb59c",
      sync: "DRIFT: DET",
      latency: "0.42ms"
    };
  }
  if (ring === "listening") {
    return {
      path: "M0 14 Q20 5 40 14 T80 14 T120 14 T160 14 T200 14 T240 14 T280 14 T320 14",
      stroke: "#f6c177",
      sync: "SCAN: LIVE",
      latency: "1.18ms"
    };
  }
  if (ring === "aligned" || ring === "resolved") {
    return {
      path: "M0 14 H90 Q110 10 130 14 T170 14 H320",
      stroke: "#9be0b0",
      sync: "SYNC: LOCK",
      latency: "0.19ms"
    };
  }
  return {
    path: "M0 14 H320",
    stroke: "#8a867e",
    sync: "SYNC: IDLE",
    latency: "0.00ms"
  };
}

export function mount({ container, controller, preview = false }) {
  const root = document.createElement("div");
  root.className = "skin-h-oscilloscope";
  let draftNote = "";

  function render(snapshot) {
    if (!snapshot?.status) return;
    const { state, status, compact, attention, observing, hasTask, receipt, busy, connected } = snapshot;
    const isSetup = !observing && !hasTask;
    const pending = state?.pendingDecision;
    const showInput = Boolean(snapshot.inputOpen || (attention && draftNote));
    const wave = waveformForState(status.ring);

    root.dataset.compact = String(compact);
    root.dataset.state = status.ring;

    const panel = document.createElement("div");
    panel.className = "skin-h-panel";

    const telemetry = document.createElement("div");
    telemetry.className = "skin-h-telemetry";
    const scopeId = document.createElement("span");
    scopeId.className = "skin-h-scope-id";
    scopeId.dataset.state = status.ring;
    scopeId.textContent = `VECTOR SCOPE // ${wave.latency}`;

    const syncWrap = document.createElement("div");
    syncWrap.className = "skin-h-sync";
    const syncText = document.createElement("span");
    syncText.textContent = isSetup ? "INIT: REQ" : wave.sync;
    syncWrap.append(syncText);
    if (!preview && controller?.openPanel) {
      const gear = document.createElement("button");
      gear.type = "button";
      gear.className = "skin-h-gear";
      gear.setAttribute("aria-label", "设置");
      gear.textContent = "⚙";
      gear.onclick = (e) => {
        e.stopPropagation();
        controller.openPanel("settingsPanel");
      };
      syncWrap.append(gear);
    }
    telemetry.append(scopeId, syncWrap);

    const waveWrap = document.createElement("div");
    waveWrap.className = "skin-h-wave-wrap";
    waveWrap.onclick = () => controller?.toggleExpanded?.();
    waveWrap.innerHTML = `<svg class="skin-h-wave" viewBox="0 0 320 28" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="${wave.path}" stroke="${wave.stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const title = document.createElement("h3");
    title.className = "skin-h-title";
    title.textContent = attention ? "有一处方向差异" : isSetup ? "连接 Codex 与检查模型" : (status.compact || "Hoop");
    title.onclick = () => controller?.toggleExpanded?.();

    panel.append(telemetry, waveWrap, title);

    if (!compact) {
      const trace = document.createElement("div");
      trace.className = "skin-h-trace";
      trace.dataset.state = status.ring;

      if (attention && pending) {
        const humanBlock = document.createElement("div");
        const humanLabel = document.createElement("span");
        humanLabel.className = "skin-h-trace-label";
        humanLabel.textContent = "你的要求";
        const humanText = document.createElement("p");
        humanText.textContent = `「${pending.humanDirection}」`;
        humanBlock.append(humanLabel, humanText);

        const agentBlock = document.createElement("div");
        const agentLabel = document.createElement("span");
        agentLabel.className = "skin-h-trace-label is-accent";
        agentLabel.textContent = "助手的回复";
        const agentText = document.createElement("p");
        agentText.textContent = `「${pending.agentDirection}」`;
        agentBlock.append(agentLabel, agentText);

        trace.append(humanBlock, agentBlock);
      } else if (receipt) {
        const block = document.createElement("div");
        const lbl = document.createElement("span");
        lbl.className = "skin-h-trace-label";
        lbl.textContent = "决策回执";
        const txt = document.createElement("p");
        txt.textContent = status.detail || status.title;
        block.append(lbl, txt);
        trace.append(block);
      } else {
        const block = document.createElement("div");
        const lbl = document.createElement("span");
        lbl.className = "skin-h-trace-label";
        lbl.textContent = isSetup ? "引导配置" : "当前状态";
        const txt = document.createElement("p");
        txt.textContent = isSetup ? "选择 Codex 工作项目并连接模型后，实时示波将自动开启。" : (status.detail || status.title);
        block.append(lbl, txt);
        trace.append(block);
      }
      panel.append(trace);

      if (attention && showInput) {
        const input = document.createElement("input");
        input.className = "skin-h-input";
        input.type = "text";
        input.placeholder = "输入精确纠偏指令…";
        input.value = draftNote || snapshot.draftNote || "";
        input.oninput = (e) => { draftNote = e.target.value; };
        panel.append(input);
      }

      const actions = document.createElement("div");
      actions.className = "skin-h-actions";
      if (attention && pending) {
        const ignoreBtn = document.createElement("button");
        ignoreBtn.type = "button";
        ignoreBtn.className = "skin-h-btn is-ghost";
        ignoreBtn.textContent = "这次忽略";
        ignoreBtn.disabled = Boolean(busy || !connected);
        ignoreBtn.onclick = () => controller?.decide?.("ignore");

        const stayBtn = document.createElement("button");
        stayBtn.type = "button";
        stayBtn.className = "skin-h-btn";
        stayBtn.textContent = "保持原方向";
        stayBtn.disabled = Boolean(busy || !connected);
        stayBtn.onclick = () => controller?.decide?.("stay", draftNote || snapshot.draftNote || "");

        const compareBtn = document.createElement("button");
        compareBtn.type = "button";
        compareBtn.className = "skin-h-btn is-primary";
        compareBtn.textContent = "先比较两种方案";
        compareBtn.disabled = Boolean(busy || !connected);
        compareBtn.onclick = () => controller?.decide?.("compare", draftNote || snapshot.draftNote || "");

        actions.append(ignoreBtn, stayBtn, compareBtn);
      } else if (isSetup) {
        const startBtn = document.createElement("button");
        startBtn.type = "button";
        startBtn.className = "skin-h-btn is-primary";
        startBtn.textContent = "连接模型并开始";
        startBtn.onclick = () => controller?.openPanel?.("analyzerPanel");
        actions.append(startBtn);
      } else if (receipt?.guidance && receipt.delivery !== "received") {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "skin-h-btn is-primary";
        copyBtn.textContent = "复制纠正内容";
        copyBtn.onclick = () => controller?.copyGuidance?.(receipt.guidance);
        actions.append(copyBtn);
      }
      if (actions.childNodes.length) panel.append(actions);
    }

    root.replaceChildren(panel);
  }

  container.replaceChildren(root);
  return {
    update: render,
    destroy() {
      root.remove();
    }
  };
}
