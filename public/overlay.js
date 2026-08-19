const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const elements = {
  shell: $(".mini-shell"),
  ring: $("#ringWrap"),
  pathMap: $("#pathMap"),
  humanPath: $(".human-path"),
  agentPath: $(".agent-path"),
  humanEnd: $(".human-end"),
  agentEnd: $(".agent-end"),
  stateLabel: $("#stateLabel"),
  stateCaption: $("#stateCaption"),
  statusSentence: $("#statusSentence"),
  quietCopy: $("#quietCopy"),
  card: $("#directionCard"),
  cardClose: $("#cardClose"),
  decisionTitle: $("#decisionTitle"),
  humanDirection: $("#humanDirection"),
  agentDirection: $("#agentDirection"),
  decisionReason: $("#decisionReason"),
  contextToggle: $("#contextToggle"),
  contextBody: $("#contextBody"),
  contextDot: $("#contextDot"),
  contextTitle: $("#contextTitle"),
  missionText: $("#missionText"),
  trajectoryText: $("#trajectoryText"),
  alignmentText: $("#alignmentText"),
  muteButton: $("#muteButton"),
  sampleButton: $("#sampleButton"),
  openFull: $("#openFull"),
  connection: $("#connection"),
  toast: $("#toast")
};

const copy = {
  dormant: ["Dormant", "Waiting quietly", "Nothing needs your attention."],
  listening: ["Listening", "Finding the shape of the task", "Hoop is understanding your direction."],
  aligned: ["Aligned", "Moving together", "Nothing needs your attention."],
  fork: ["Fork", "A meaningful choice appeared", "One direction is worth noticing."],
  drift: ["Drift", "The paths may be separating", "A gentle correction may help."],
  resolved: ["Resolved", "Your choice is folded back in", "The directions are coming together again."]
};

let currentState = null;
let toastTimer = null;
let sampleRunning = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Hoop request failed");
  return payload;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2200);
}


function truncate(value, max = 150) {
  const text = String(value || "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function render(state, options = {}) {
  currentState = state;
  const status = state.status || "dormant";
  const stateCopy = copy[status] || copy.dormant;
  const pending = state.pendingDecision;
  const shouldShow = Boolean(pending && !state.muted && ["fork", "drift"].includes(status) && !options.hideDecision);

  elements.ring.dataset.state = status;
  elements.pathMap.dataset.state = status;
  elements.shell.classList.toggle("has-decision", shouldShow);

  const pathGeometry = {
    fork: {
      human: "M24 48 C95 48 122 38 180 28 S278 22 336 22",
      agent: "M24 48 C95 48 122 58 180 68 S278 74 336 74",
      humanY: 22,
      agentY: 74
    },
    drift: {
      human: "M24 48 C95 48 122 34 180 18 S278 14 336 12",
      agent: "M24 48 C95 48 122 62 180 79 S278 83 336 86",
      humanY: 12,
      agentY: 86
    },
    aligned: {
      human: "M24 48 C108 48 126 48 180 48 S276 48 336 48",
      agent: "M24 48 C108 48 126 48 180 48 S276 48 336 48",
      humanY: 48,
      agentY: 48
    }
  };
  const geometry = pathGeometry[status] || pathGeometry.aligned;
  elements.humanPath.setAttribute("d", geometry.human);
  elements.agentPath.setAttribute("d", geometry.agent);
  elements.humanEnd.setAttribute("cy", geometry.humanY);
  elements.agentEnd.setAttribute("cy", geometry.agentY);
  elements.stateLabel.textContent = stateCopy[0];
  elements.stateCaption.textContent = stateCopy[1];
  elements.statusSentence.textContent = state.muted ? "Quiet for this task." : stateCopy[2];
  elements.quietCopy.classList.toggle("hidden", shouldShow);
  elements.card.hidden = !shouldShow;

  if (shouldShow) {
    elements.decisionTitle.textContent = pending.title || stateCopy[2];
    elements.humanDirection.textContent = truncate(pending.humanDirection || state.mission?.summary || "Keep the human direction.", 150);
    elements.agentDirection.textContent = truncate(pending.agentDirection || state.trajectory?.summary || "A different direction is forming.", 150);
    elements.decisionReason.textContent = truncate(pending.reasons?.[0] || pending.why || "This choice may materially change the result.", 205);
  }

  const mission = state.mission?.summary || "No active mission";
  const trajectory = state.trajectory?.summary || "Waiting quietly.";
  const score = state.mission?.raw ? Math.round(Number(state.alignment?.score ?? 1) * 100) : null;
  elements.contextTitle.textContent = truncate(mission, 72);
  elements.missionText.textContent = mission;
  elements.trajectoryText.textContent = trajectory;
  elements.alignmentText.textContent = score === null ? "alignment —" : `alignment ${score}%`;
  elements.muteButton.textContent = state.muted ? "listen again" : "quiet for this task";

  const dotColors = {
    dormant: "#77717f", listening: "#b585ff", aligned: "#69b5ff",
    fork: "#b585ff", drift: "#ffad7d", resolved: "#78efd2"
  };
  elements.contextDot.style.background = dotColors[status] || dotColors.dormant;
  elements.contextDot.style.color = dotColors[status] || dotColors.dormant;
}

async function decide(action) {
  try {
    const payload = await api("/api/decision", { method: "POST", body: { action } });
    render(payload.state);
    const messages = {
      stay: "Your direction is back in the loop.",
      compare: "The agent can compare both paths now.",
      ignore: "Letting this direction continue."
    };
    showToast(messages[action] || "Decision recorded.");

    if (action === "stay") {
      await sleep(900);
      const aligned = structuredClone(payload.state);
      aligned.status = "aligned";
      aligned.alignment.score = 0.97;
      render(aligned, { hideDecision: true });
    }
  } catch (error) {
    showToast(error.message);
  }
}

async function runSample() {
  if (sampleRunning) return;
  sampleRunning = true;
  elements.sampleButton.disabled = true;
  elements.sampleButton.querySelector("span").textContent = "Running the sample…";

  try {
    let state = await api("/api/reset", { method: "POST" });
    const listening = structuredClone(state);
    listening.status = "listening";
    listening.mission.summary = "Understanding the task…";
    render(listening, { hideDecision: true });
    await sleep(650);

    state = await api("/api/intent", {
      method: "POST",
      body: {
        prompt: "Add an Excerpt Notebook. Keep it peer-level with the other notes. Do not create separate navigation or ordering.",
        newTask: true
      }
    });
    render(state, { hideDecision: true });
    await sleep(850);

    const aligned = await api("/api/check", {
      method: "POST",
      body: {
        direction: "Inspect and reuse the existing peer-level note model.",
        why: "Understand the existing structure before changing it.",
        impact: "medium",
        reversibility: "easy"
      }
    });
    render(aligned.state, { hideDecision: true });
    await sleep(850);

    const fork = await api("/api/check", {
      method: "POST",
      body: {
        direction: "Create a specialized excerpt subsystem with separate navigation and ordering.",
        why: "This changes the product structure and future implementation.",
        impact: "high",
        reversibility: "hard",
        alternatives: ["Reuse the existing note model", "Create a specialized subsystem"]
      }
    });
    render(fork.state);
    showToast("A meaningful fork appeared.");
  } catch (error) {
    showToast(error.message);
  } finally {
    sampleRunning = false;
    elements.sampleButton.disabled = false;
    elements.sampleButton.querySelector("span").textContent = "Try the sample fork";
  }
}

function connectEvents() {
  const source = new EventSource("/events");
  source.onopen = () => {
    elements.connection.innerHTML = "<i></i>local";
  };
  source.onmessage = (event) => {
    try { render(JSON.parse(event.data)); } catch { /* malformed state is ignored */ }
  };
  source.onerror = () => {
    elements.connection.innerHTML = '<i style="background:#ffad7d"></i>reconnecting';
  };
}

elements.contextToggle.addEventListener("click", () => {
  const expanded = elements.contextToggle.getAttribute("aria-expanded") === "true";
  elements.contextToggle.setAttribute("aria-expanded", String(!expanded));
  elements.contextBody.hidden = expanded;
});

elements.sampleButton.addEventListener("click", runSample);
elements.openFull.addEventListener("click", () => window.open("/", "_blank", "noopener"));
elements.cardClose.addEventListener("click", () => decide("ignore"));
elements.muteButton.addEventListener("click", async () => {
  try {
    const state = await api("/api/mute", { method: "POST", body: { muted: !currentState?.muted } });
    render(state);
    showToast(state.muted ? "Hoop is quiet for this task." : "Hoop is listening again.");
  } catch (error) {
    showToast(error.message);
  }
});
$$('[data-decision]').forEach((button) => button.addEventListener("click", () => decide(button.dataset.decision)));

document.addEventListener("keydown", (event) => {
  if (elements.card.hidden) return;
  if (event.key === "1") decide("stay");
  if (event.key === "2") decide("compare");
  if (event.key === "3" || event.key === "Escape") decide("ignore");
});

try {
  render(await api("/api/state"));
  connectEvents();
} catch (error) {
  elements.connection.innerHTML = '<i style="background:#ffad7d"></i>offline';
  showToast(error.message);
}
