function badgeForRing(ring, isSetup) {
  if (isSetup) return "SETUP";
  return {
    drift: "ALERT",
    fork: "FORK",
    listening: "SCAN",
    aligned: "SYNC",
    resolved: "DONE",
    awaiting: "WAIT",
    paused: "HOLD",
    dormant: "IDLE",
    unknown: "INFO"
  }[ring] || "IDLE";
}

export function mount({ container, controller, preview = false }) {
  const root = document.createElement("div");
  root.className = "skin-c1-op1";
  let draftNote = "";

  function render(snapshot) {
    if (!snapshot?.status) return;
    const { state, system, status, compact, attention, observing, hasTask, receipt, busy, connected } = snapshot;
    const isSetup = !observing && !hasTask;
    const pending = state?.pendingDecision;
    const showInput = Boolean(snapshot.inputOpen || (attention && draftNote));
    root.dataset.compact = String(compact);
    root.dataset.state = status.ring;

    const chassis = document.createElement("div");
    chassis.className = "skin-c1-chassis";

    const rail = document.createElement("div");
    rail.className = "skin-c1-rail";

    const brand = document.createElement("div");
    brand.className = "skin-c1-brand";
    const led = document.createElement("span");
    led.className = "skin-c1-led";
    led.dataset.state = status.ring;
    const label = document.createElement("span");
    label.textContent = "HOOP-C1 // MONITOR";
    brand.append(led, label);

    const railRight = document.createElement("div");
    railRight.className = "skin-c1-rail-right";
    const ch = document.createElement("span");
    ch.className = "skin-c1-ch";
    ch.textContent = system?.project?.name ? `CH · ${system.project.name.slice(0, 10)}` : "CH-04";
    railRight.append(ch);

    if (!preview && controller?.openPanel) {
      const gear = document.createElement("button");
      gear.type = "button";
      gear.className = "skin-c1-gear";
      gear.setAttribute("aria-label", "设置");
      gear.textContent = "⚙";
      gear.onclick = (e) => {
        e.stopPropagation();
        controller.openPanel("settingsPanel");
      };
      railRight.append(gear);
    }

    rail.append(brand, railRight);
    chassis.append(rail);

    const oled = document.createElement("div");
    oled.className = "skin-c1-oled";
    oled.onclick = () => {
      if (controller?.toggleExpanded) controller.toggleExpanded();
    };

    const oledHead = document.createElement("div");
    oledHead.className = "skin-c1-oled-head";
    const title = document.createElement("span");
    title.className = "skin-c1-oled-title";
    title.textContent = attention ? "有一处方向差异" : isSetup ? "连接 Codex 与模型" : (status.compact || "Hoop");
    const badge = document.createElement("span");
    badge.className = "skin-c1-oled-badge";
    badge.dataset.state = status.ring;
    badge.textContent = badgeForRing(status.ring, isSetup);
    oledHead.append(title, badge);
    oled.append(oledHead);

    if (compact) {
      const sub = document.createElement("div");
      sub.className = "skin-c1-oled-sub";
      sub.textContent = snapshot.taskName || system?.project?.name || "等待 Codex 任务";
      oled.append(sub);
    } else {
      const body = document.createElement("div");
      body.className = "skin-c1-oled-body";
      if (attention && pending) {
        const req = document.createElement("p");
        req.className = "skin-c1-line";
        req.innerHTML = "<strong>你的要求:</strong>";
        req.append(document.createTextNode(`「${pending.humanDirection}」`));
        const rep = document.createElement("p");
        rep.className = "skin-c1-line is-agent";
        rep.innerHTML = "<strong>助手回复:</strong>";
        rep.append(document.createTextNode(`「${pending.agentDirection}」`));
        body.append(req, rep);
        if (showInput) {
          const input = document.createElement("input");
          input.className = "skin-c1-input";
          input.type = "text";
          input.placeholder = "补充纠偏要求（回车或点击按钮发送）…";
          input.value = draftNote || snapshot.draftNote || "";
          input.onclick = (e) => e.stopPropagation();
          input.oninput = (e) => { draftNote = e.target.value; };
          body.append(input);
        }
      } else if (receipt) {
        const line = document.createElement("p");
        line.className = "skin-c1-line is-agent";
        line.innerHTML = "<strong>回执:</strong>";
        line.append(document.createTextNode(status.detail || status.title));
        body.append(line);
      } else if (isSetup) {
        const line = document.createElement("p");
        line.className = "skin-c1-line";
        line.textContent = "选择工作项目并连接检查模型，开始实时对照任务方向。";
        body.append(line);
      } else {
        const line = document.createElement("p");
        line.className = "skin-c1-line";
        line.textContent = status.detail || status.title;
        body.append(line);
      }
      oled.append(body);
    }

    chassis.append(oled);

    if (!compact) {
      const keys = document.createElement("div");
      keys.className = "skin-c1-keys";
      if (attention && pending) {
        const ignoreBtn = document.createElement("button");
        ignoreBtn.type = "button";
        ignoreBtn.className = "skin-c1-key is-ghost";
        ignoreBtn.textContent = "这次忽略";
        ignoreBtn.disabled = Boolean(busy || !connected);
        ignoreBtn.onclick = () => controller?.decide?.("ignore");

        const stayBtn = document.createElement("button");
        stayBtn.type = "button";
        stayBtn.className = "skin-c1-key";
        stayBtn.textContent = "保持原方向";
        stayBtn.disabled = Boolean(busy || !connected);
        stayBtn.onclick = () => controller?.decide?.("stay", draftNote || snapshot.draftNote || "");

        const compareBtn = document.createElement("button");
        compareBtn.type = "button";
        compareBtn.className = "skin-c1-key is-primary";
        compareBtn.textContent = "先比较两种方案";
        compareBtn.disabled = Boolean(busy || !connected);
        compareBtn.onclick = () => controller?.decide?.("compare", draftNote || snapshot.draftNote || "");

        keys.append(ignoreBtn, stayBtn, compareBtn);
      } else if (isSetup) {
        const startBtn = document.createElement("button");
        startBtn.type = "button";
        startBtn.className = "skin-c1-key is-primary";
        startBtn.textContent = "连接模型并开始";
        startBtn.onclick = () => controller?.openPanel?.("analyzerPanel");
        keys.append(startBtn);
      } else if (receipt?.guidance && receipt.delivery !== "received") {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "skin-c1-key is-primary";
        copyBtn.textContent = "复制纠正内容";
        copyBtn.onclick = () => controller?.copyGuidance?.(receipt.guidance);
        keys.append(copyBtn);
      }
      if (keys.childNodes.length) chassis.append(keys);
    }

    root.replaceChildren(chassis);
  }

  container.replaceChildren(root);
  return {
    update: render,
    destroy() {
      root.remove();
    }
  };
}
