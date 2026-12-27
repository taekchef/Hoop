function codeForRing(ring, isSetup) {
  if (isSetup) return "F3 / 00";
  return {
    drift: "F3 / 01",
    fork: "F3 / 02",
    listening: "F3 / 03",
    aligned: "F3 / OK",
    resolved: "F3 / OK",
    awaiting: "F3 / 04",
    paused: "F3 / --",
    dormant: "F3 / 00",
    unknown: "F3 / ??"
  }[ring] || "F3 / 00";
}

export function mount({ container, controller, preview = false }) {
  const root = document.createElement("div");
  root.className = "skin-f3-swiss";
  let draftNote = "";

  function render(snapshot) {
    if (!snapshot?.status) return;
    const { state, status, compact, attention, observing, hasTask, receipt, busy, connected } = snapshot;
    const isSetup = !observing && !hasTask;
    const pending = state?.pendingDecision;
    const showInput = Boolean(snapshot.inputOpen || (attention && draftNote));

    root.dataset.compact = String(compact);
    root.dataset.state = status.ring;

    const sheet = document.createElement("div");
    sheet.className = "skin-f3-sheet";

    const ruler = document.createElement("div");
    ruler.className = "skin-f3-ruler";
    const bar = document.createElement("span");
    bar.className = "skin-f3-bar";
    bar.dataset.state = status.ring;
    const code = document.createElement("span");
    code.className = "skin-f3-code";
    code.textContent = codeForRing(status.ring, isSetup);
    const ruleLine = document.createElement("span");
    ruleLine.className = "skin-f3-rule-line";
    ruler.append(bar, code, ruleLine);

    if (!preview && controller?.openPanel) {
      const gear = document.createElement("button");
      gear.type = "button";
      gear.className = "skin-f3-gear";
      gear.setAttribute("aria-label", "设置");
      gear.textContent = "⚙";
      gear.onclick = (e) => {
        e.stopPropagation();
        controller.openPanel("settingsPanel");
      };
      ruler.append(gear);
    }

    const heading = document.createElement("h3");
    heading.className = "skin-f3-heading";
    heading.textContent = attention ? "有一处方向差异" : isSetup ? "连接 Codex 与检查模型" : (status.compact || "Hoop");
    heading.onclick = () => controller?.toggleExpanded?.();

    sheet.append(ruler, heading);

    if (!compact) {
      const grid = document.createElement("div");
      grid.className = "skin-f3-grid";

      if (attention && pending) {
        const row1 = document.createElement("div");
        row1.className = "skin-f3-row";
        const k1 = document.createElement("span");
        k1.className = "skin-f3-key";
        k1.textContent = "你的要求";
        const v1 = document.createElement("p");
        v1.className = "skin-f3-val";
        v1.textContent = `「${pending.humanDirection}」`;
        row1.append(k1, v1);

        const row2 = document.createElement("div");
        row2.className = "skin-f3-row";
        const k2 = document.createElement("span");
        k2.className = "skin-f3-key is-accent";
        k2.textContent = "助手的回复";
        const v2 = document.createElement("p");
        v2.className = "skin-f3-val";
        v2.textContent = `「${pending.agentDirection}」`;
        row2.append(k2, v2);

        grid.append(row1, row2);
      } else {
        const row = document.createElement("div");
        row.className = "skin-f3-row";
        const k = document.createElement("span");
        k.className = "skin-f3-key";
        k.textContent = receipt ? "回执" : isSetup ? "配置" : "状态";
        const v = document.createElement("p");
        v.className = "skin-f3-val";
        v.textContent = isSetup ? "选择项目并连接模型后开始观察。" : (status.detail || status.title);
        row.append(k, v);
        grid.append(row);
      }

      sheet.append(grid);

      if (attention && showInput) {
        const input = document.createElement("input");
        input.className = "skin-f3-input";
        input.type = "text";
        input.placeholder = "补充简短纠偏说明…";
        input.value = draftNote || snapshot.draftNote || "";
        input.oninput = (e) => { draftNote = e.target.value; };
        sheet.append(input);
      }

      const actions = document.createElement("div");
      actions.className = "skin-f3-actions";
      if (attention && pending) {
        const ignoreBtn = document.createElement("button");
        ignoreBtn.type = "button";
        ignoreBtn.className = "skin-f3-btn is-ghost";
        ignoreBtn.textContent = "这次忽略";
        ignoreBtn.disabled = Boolean(busy || !connected);
        ignoreBtn.onclick = () => controller?.decide?.("ignore");

        const stayBtn = document.createElement("button");
        stayBtn.type = "button";
        stayBtn.className = "skin-f3-btn";
        stayBtn.textContent = "保持原方向";
        stayBtn.disabled = Boolean(busy || !connected);
        stayBtn.onclick = () => controller?.decide?.("stay", draftNote || snapshot.draftNote || "");

        const compareBtn = document.createElement("button");
        compareBtn.type = "button";
        compareBtn.className = "skin-f3-btn is-primary";
        compareBtn.textContent = "先比较两种方案";
        compareBtn.disabled = Boolean(busy || !connected);
        compareBtn.onclick = () => controller?.decide?.("compare", draftNote || snapshot.draftNote || "");

        actions.append(ignoreBtn, stayBtn, compareBtn);
      } else if (isSetup) {
        const startBtn = document.createElement("button");
        startBtn.type = "button";
        startBtn.className = "skin-f3-btn is-primary";
        startBtn.textContent = "连接模型并开始";
        startBtn.onclick = () => controller?.openPanel?.("analyzerPanel");
        actions.append(startBtn);
      } else if (receipt?.guidance && receipt.delivery !== "received") {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "skin-f3-btn is-primary";
        copyBtn.textContent = "复制纠正内容";
        copyBtn.onclick = () => controller?.copyGuidance?.(receipt.guidance);
        actions.append(copyBtn);
      }
      if (actions.childNodes.length) sheet.append(actions);
    }

    root.replaceChildren(sheet);
  }

  container.replaceChildren(root);
  return {
    update: render,
    destroy() {
      root.remove();
    }
  };
}
