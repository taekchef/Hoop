const params = new URLSearchParams(window.location.search);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const elements = {
  ring: $("#ringWrap"),
  stateLabel: $("#stateLabel"),
  stateCaption: $("#stateCaption"),
  statusSentence: $("#statusSentence"),
  card: $("#directionCard"),
  cardClose: $("#cardClose"),
  decisionTitle: $("#decisionTitle"),
  humanDirection: $("#humanDirection"),
  agentDirection: $("#agentDirection"),
  decisionReason: $("#decisionReason"),
  missionText: $("#missionText"),
  trajectoryText: $("#trajectoryText"),
  projectName: $("#projectName"),
  alignmentValue: $("#alignmentValue"),
  alignmentBar: $("#alignmentBar"),
  timeline: $("#timeline"),
  timelineCount: $("#timelineCount"),
  intentInput: $("#intentInput"),
  directionInput: $("#directionInput"),
  impactInput: $("#impactInput"),
  reversibilityInput: $("#reversibilityInput"),
  captureButton: $("#captureButton"),
  checkButton: $("#checkButton"),
  resetButton: $("#resetButton"),
  runStoryButton: $("#runStoryButton"),
  stanceSelect: $("#stanceSelect"),
  muteButton: $("#muteButton"),
  connection: $("#connection"),
  toast: $("#toast")
};

const stateCopy = {
  dormant: ["Dormant", "No active direction", "Quiet until a task begins"],
  listening: ["Listening", "Understanding your intent", "Reading the shape of the task"],
  aligned: ["Aligned", "Directions move together", "No attention needed"],
  fork: ["Fork", "A meaningful choice appeared", "One small decision deserves you"],
  drift: ["Drift", "The paths may be separating", "A gentle correction may help"],
  resolved: ["Resolved", "Your decision is applied", "Back on track"]
};

let currentState = null;
let toastTimer = null;
let storyRunning = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json.error || "Hoop request failed");
  return json;
}

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2400);
}

function truncate(value, max = 180) {
  const text = String(value || "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderTimeline(items = []) {
  const recent = [...items].reverse().slice(0, 8);
  elements.timelineCount.textContent = String(items.length);
  elements.timeline.innerHTML = recent.length
    ? recent.map((item) => `
      <li>
        <i style="background:${timelineColor(item.type)}"></i>
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <p>${escapeHtml(item.detail || item.type)}</p>
        </div>
      </li>`).join("")
    : `<li><i></i><div><strong>Nothing yet</strong><p>Hoop will stay quiet until work begins.</p></div></li>`;
}

function timelineColor(type) {
  if (["fork", "decision", "correction"].includes(type)) return "#b283ff";
  if (type === "drift") return "#ff9b70";
  if (["aligned", "finish"].includes(type)) return "#65cfff";
  if (type === "intent") return "#ff8ec7";
  return "#777482";
}

function render(state, { preview = false } = {}) {
  currentState = state;
  const status = state.status || "dormant";
  const copy = stateCopy[status] || stateCopy.dormant;
  elements.ring.dataset.state = status;
  elements.stateLabel.textContent = copy[0];
  elements.stateCaption.textContent = copy[1];
  elements.statusSentence.textContent = state.muted ? "Muted for this task" : copy[2];
  elements.projectName.textContent = state.project?.name || "project";
  elements.missionText.textContent = state.mission?.summary || "No active direction yet.";
  elements.trajectoryText.textContent = state.trajectory?.summary || "Hoop is waiting quietly.";

  const score = Number(state.alignment?.score ?? 1);
  elements.alignmentValue.textContent = state.mission?.raw ? `${Math.round(score * 100)}%` : "—";
  elements.alignmentBar.style.width = state.mission?.raw ? `${Math.round(score * 100)}%` : "0%";
  elements.alignmentBar.style.background = status === "drift"
    ? "linear-gradient(90deg,#b283ff,#ff9b70)"
    : status === "resolved"
      ? "linear-gradient(90deg,#74efd0,#59d9ff)"
      : "linear-gradient(90deg,#b283ff,#65cfff)";

  elements.stanceSelect.value = state.stance || "balance";
  elements.muteButton.classList.toggle("active", Boolean(state.muted));
  elements.muteButton.title = state.muted ? "Unmute Hoop" : "Mute Hoop for this task";
  renderTimeline(state.timeline);

  const decision = state.pendingDecision;
  const shouldShow = !preview && decision && !state.muted && ["fork", "drift"].includes(status);
  elements.card.hidden = !shouldShow;
  if (shouldShow) {
    elements.decisionTitle.textContent = decision.title;
    elements.humanDirection.textContent = truncate(decision.humanDirection, 155);
    elements.agentDirection.textContent = truncate(decision.agentDirection, 155);
    elements.decisionReason.textContent = truncate(decision.reasons?.[0] || decision.why || "This may change the shape of the result.", 220);
  }
}

async function captureIntent({ newTask = true, quiet = false } = {}) {
  const prompt = elements.intentInput.value.trim();
  if (!prompt) return toast("Add a direction first.");
  elements.captureButton.disabled = true;
  try {
    const state = await api("/api/intent", { method: "POST", body: { prompt, newTask } });
    render(state);
    if (!quiet) toast("Direction captured. Hoop can stay quiet now.");
    return state;
  } catch (error) {
    toast(error.message);
  } finally {
    elements.captureButton.disabled = false;
  }
}

async function checkDirection({ quiet = false, direction } = {}) {
  const proposed = direction || elements.directionInput.value.trim();
  if (!proposed) return toast("Add an agent direction first.");
  elements.checkButton.disabled = true;
  try {
    const payload = await api("/api/check", {
      method: "POST",
      body: {
        direction: proposed,
        why: "This choice affects the product structure and future implementation.",
        impact: elements.impactInput.value,
        reversibility: elements.reversibilityInput.value,
        alternatives: ["Reuse the existing model", "Create a specialized subsystem"]
      }
    });
    render(payload.state);
    if (!quiet) {
      toast(payload.result.status === "aligned" ? "The directions still look aligned." : "Hoop found a direction worth noticing.");
    }
    return payload;
  } catch (error) {
    toast(error.message);
  } finally {
    elements.checkButton.disabled = false;
  }
}

async function decide(action) {
  try {
    const payload = await api("/api/decision", { method: "POST", body: { action } });
    render(payload.state);
    const messages = {
      stay: "Your direction was folded back into the work.",
      compare: "The agent can now compare both paths.",
      ignore: "Ignored. Hoop will not repeat this concern."
    };
    toast(messages[action] || "Decision recorded.");
    if (action === "stay") {
      await sleep(1100);
      const aligned = structuredClone(payload.state);
      aligned.status = "aligned";
      aligned.alignment.score = 0.96;
      render(aligned, { preview: true });
    }
  } catch (error) {
    toast(error.message);
  }
}

async function resetAll({ quiet = false } = {}) {
  const state = await api("/api/reset", { method: "POST" });
  render(state);
  if (!quiet) toast("Hoop reset for this project.");
  return state;
}

async function runStory() {
  if (storyRunning) return;
  storyRunning = true;
  elements.runStoryButton.disabled = true;
  elements.runStoryButton.textContent = "Running…";
  try {
    await resetAll({ quiet: true });
    const previewListening = structuredClone(currentState);
    previewListening.status = "listening";
    previewListening.mission.summary = "Understanding the task…";
    render(previewListening, { preview: true });
    await sleep(1000);

    await captureIntent({ newTask: true, quiet: true });
    await sleep(1250);

    const aligned = await api("/api/check", {
      method: "POST",
      body: {
        direction: "Inspect the existing note model and reuse its peer-level navigation.",
        why: "Understand the current structure before changing it.",
        impact: "medium",
        reversibility: "easy"
      }
    });
    render(aligned.state);
    await sleep(1400);

    elements.directionInput.value = "Create a specialized excerpt subsystem with its own navigation and ordering controls.";
    await checkDirection({ quiet: true });
    toast("A meaningful fork appeared. You choose what happens next.");
  } catch (error) {
    toast(error.message);
  } finally {
    storyRunning = false;
    elements.runStoryButton.disabled = false;
    elements.runStoryButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 7 8 5-8 5V7Z"></path></svg> Run the story`;
  }
}

function previewState(status) {
  const preview = structuredClone(currentState || {
    status: "dormant",
    project: { name: "project" },
    mission: {}, trajectory: {}, alignment: { score: 1 }, timeline: []
  });
  preview.status = status;
  if (["fork", "drift"].includes(status)) {
    preview.pendingDecision = null;
    preview.mission.summary ||= "Keep the feature inside the existing product model.";
    preview.trajectory.summary ||= "Introduce a separate specialized subsystem.";
  }
  render(preview, { preview: true });
  setTimeout(() => currentState && render(currentState), 1800);
}

function connectEvents() {
  const source = new EventSource("/events");
  source.onopen = () => {
    elements.connection.innerHTML = `<i></i> local`;
    elements.connection.classList.remove("offline");
  };
  source.onmessage = (event) => {
    try { render(JSON.parse(event.data)); } catch { /* ignore malformed event */ }
  };
  source.onerror = () => {
    elements.connection.innerHTML = `<i style="background:#ff9b70"></i> reconnecting`;
  };
}

elements.captureButton.addEventListener("click", () => captureIntent());
elements.checkButton.addEventListener("click", () => checkDirection());
elements.resetButton.addEventListener("click", () => resetAll());
elements.runStoryButton.addEventListener("click", runStory);
elements.cardClose.addEventListener("click", () => decide("ignore"));
$$('[data-decision]').forEach((button) => button.addEventListener("click", () => decide(button.dataset.decision)));
$$('[data-preview-state]').forEach((button) => button.addEventListener("click", () => previewState(button.dataset.previewState)));
elements.stanceSelect.addEventListener("change", async () => {
  const state = await api("/api/stance", { method: "POST", body: { stance: elements.stanceSelect.value } });
  render(state);
  toast(`Stance: ${elements.stanceSelect.options[elements.stanceSelect.selectedIndex].text}`);
});
elements.muteButton.addEventListener("click", async () => {
  const state = await api("/api/mute", { method: "POST", body: { muted: !currentState?.muted } });
  render(state);
  toast(state.muted ? "Hoop is quiet for this task." : "Hoop is listening again.");
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "h") {
    event.preventDefault();
    if (elements.card.hidden) runStory();
    else decide("stay");
  }
});

try {
  render(await api("/api/state"));
  if (!params.has("snapshot")) connectEvents();
} catch (error) {
  toast(error.message);
}
