# Hoop v0.1 — Product and Technical Specification

**Status:** Product specification; v0.1 runnable slice implemented in this repository  
**Date:** 2026-08-19  
**Working definition:** An ambient direction layer for coding agents  
**Initial platforms:** macOS, Codex CLI, Claude Code, Pi; Kimi Code next

---

## 0. The product decision

Hoop should **not** become another coding-agent workspace, task dashboard, permission system, plan mode, or approval queue.

It should be a very small layer that lives around the coding agent the user already uses.

> **Hoop gives the user a quiet visual sense of whether their intent and the agent’s current direction are still moving together.**

The product has only two visible forms:

1. **A tiny two-arc ring** that normally stays whole and quiet.
2. **A compact direction card** that appears only when a meaningful fork or drift deserves human judgment.

The default behavior is advisory:

- Hoop suggests; it does not police.
- Hoop may be ignored without stopping the agent.
- Hoop does not duplicate the host agent’s permissions or sandbox.
- Hoop never exposes raw chain-of-thought.
- Hoop does not require the user to switch to a second workspace.

The best shorthand is:

> **Not a supervisor. A compass.**

---

## 1. Product promise

### One-line promise

**Keep your real direction present while the agent works.**

### User problem

A user tells a coding agent what they want. The agent then reads files, forms assumptions, selects an architecture, and starts implementing. The user may only discover much later that the implementation follows a subtly different product model.

The failure is not always a factual mistake. It is often a **trajectory mistake**:

- the task is technically completed but the product idea has changed;
- a peer-level object becomes a special subsystem;
- a small feature becomes a new hierarchy;
- the agent optimizes for implementation convenience instead of the user’s mental model;
- the agent follows the words but loses the underlying intention.

Hoop makes that divergence visible early enough for one small human decision to matter.

### Product outcome

The user should feel:

- “I did not have to babysit the agent.”
- “I could see when the important direction changed.”
- “I could steer it with one click or one short answer.”
- “The agent still moved quickly.”
- “This still feels like Codex, Claude Code, Kimi, or Pi—not a replacement product.”

---

## 2. Design principles

### 2.1 Silent by default

A successful Hoop session may contain no visible intervention.

Routine reads, edits, searches, formatting, test runs, and reversible implementation choices should not produce cards, notifications, or model calls.

### 2.2 Suggest, never gate

The initial product has no general blocking mode.

Hoop’s normal actions are:

- stay silent;
- show a direction;
- suggest a correction;
- offer an alternative;
- let the user ignore it.

Security and destructive-action approval remain the responsibility of the host agent’s native permission system.

### 2.3 One glance, one decision

A visible intervention must answer three questions in a few seconds:

1. What did I appear to mean?
2. Where is the agent currently going?
3. What are my useful choices now?

It must not require opening a timeline, reading a report, or inspecting hidden reasoning.

### 2.4 Human intent is authoritative

Hoop keeps three different objects separate:

- **User direction:** what the human asked for or explicitly corrected.
- **Agent path:** what the agent currently proposes or implements.
- **Hoop hypothesis:** Hoop’s fallible interpretation of the difference.

Hoop must never silently replace the user’s direction with the agent’s interpretation.

### 2.5 No second workflow

The user continues to open and use the original agent normally.

Hoop attaches through hooks, plugins, extensions, and MCP. A tiny native overlay is allowed because it does not become a second workspace; it is only a visual surface attached to the current agent session.

### 2.6 Local first and disposable

The default state is local. The user can delete it. The product does not require a cloud account.

Project memory is opt-in or explicitly visible. Full transcripts are not stored by Hoop.

### 2.7 Model-independent product semantics

Codex, Claude Code, Kimi, and Pi may expose different event surfaces and have different model behavior. Hoop should normalize them into the same concepts:

- mission;
- trajectory;
- fork;
- drift;
- user decision;
- resolution.

---

## 3. The visual concept

## 3.1 The Hoop glyph

The core mark is composed of **two arcs**:

- **Outer arc — Human direction**
- **Inner arc — Agent direction**

The visual model is literal:

- When the two directions align, the arcs overlap and read as one calm ring.
- While Hoop is updating, the arcs loosen slightly.
- At a meaningful fork, the inner arc rotates away from the outer arc.
- During clear drift, the gap becomes larger and warmer in tone.
- After the user resolves the direction, the arcs return together.

This gives the user a visual answer without requiring text.

### States

| State | Ring behavior | Visible text | Interaction |
|---|---|---|---|
| Dormant | Thin neutral ring | None | None |
| Listening | Arcs breathe or loosen slightly | `listening` only when opened | None |
| Aligned | Arcs overlap | `aligned` | Click to peek |
| Fork | Arcs separate moderately; small dot appears | `one direction to consider` | Open compact card |
| Drift | Arcs separate strongly; agent arc shifts toward amber | `path may be drifting` | Open compact card |
| Resolved | Arcs close; brief soft confirmation spark | `resolved` | Auto-collapse |

### Accessibility

Color is never the only signal.

- Arc separation communicates state geometrically.
- Labels are available to screen readers.
- Reduced-motion mode removes breathing and drawing animations.
- Keyboard choices map to `1`, `2`, and `3` in terminal contexts.

## 3.2 Placement

Hoop uses the lightest surface available in each host:

1. **Native host surface**, where custom rendering is possible.
2. **Tiny macOS overlay**, anchored near the active terminal or agent window.
3. **Text fallback**, rendered as a compact host-native message.

It should never permanently occupy a large right sidebar.

The default idle footprint is approximately one ring plus one short status label.

## 3.3 The direction card

The card is non-modal and visually compact.

```text
◌ A different direction is forming

      your intent  ───────────────╮
                                   ╰──
      agent path  ───────────╮
                              ╰──────

YOU
Keep excerpts inside the normal notebook model.

AGENT
Create a specialized subsystem with separate navigation.

[ Stay with my direction ] [ Compare both ] [ Ignore ]
```

### Required card elements

- one calm title;
- one simple path visualization;
- one sentence for the user direction;
- one sentence for the agent path;
- no more than three primary choices;
- no confidence percentage by default;
- no diagnostic dump;
- no red warning style for ordinary product disagreement.

### Standard actions

- **Stay with my direction** — injects a concise correction into the same agent session.
- **Compare both** — asks the agent to compare consequences before implementation continues.
- **Ignore** — dismisses Hoop and lets the current path continue.

Secondary actions behind an overflow menu:

- Update my direction
- Do not ask about this again
- Mute Hoop for this task
- Explain why Hoop noticed this

## 3.4 Tone

Hoop should feel calm, slightly playful, and precise—not corporate, defensive, or safety-heavy.

Recommended visual characteristics:

- adaptive light and dark themes;
- generous whitespace;
- rounded geometry derived from the ring;
- soft violet/blue arcs;
- mint for resolution;
- amber only for clear drift;
- no permanent red state;
- subtle spring motion rather than loading spinners;
- system typography first;
- no dense charts or project-management metaphors.

---

## 4. Typical user journey

### 4.1 Installation

The user installs Hoop for the agents already present on their machine:

```bash
hoop install
```

Example result:

```text
Hoop found:
✓ Codex CLI
✓ Claude Code
✓ Pi
○ Kimi Code

Visual surface: macOS overlay
Behavior: Balance
Storage: local, session-only
```

The installer adds the correct host plugin, hooks, MCP configuration, or extension. It must show exactly what it changes and support clean uninstall.

### 4.2 Normal task start

The user opens Codex as usual and types:

```text
Add an Excerpt Notebook. It should sit at the same level as the other notes and feel like another normal notebook.
```

Hoop receives the prompt through the host adapter and stores a compact direction:

```text
Excerpt Notebook remains a peer of existing notes.
```

The ring briefly enters `Listening`, then becomes `Aligned`.

The user does not confirm a task contract or complete a form.

### 4.3 Silent work

The agent reads files and makes routine edits. Hoop records only low-cost event metadata and stays silent.

No visible queue is created.

### 4.4 Meaningful fork

The agent proposes or starts creating a dedicated excerpt subsystem with independent navigation and ordering.

Hoop detects a likely trajectory difference and opens one compact direction card.

The agent is not automatically blocked. The user can choose, ignore, or continue typing.

### 4.5 Human decision

The user chooses **Stay with my direction**.

Hoop sends a short steering message into the current agent session:

```text
Keep the Excerpt Notebook peer-level with existing notes. Revise the approach so it does not introduce separate navigation or ordering.
```

The card collapses. The ring returns toward alignment.

### 4.6 Completion

When the agent tries to finish, Hoop performs one lightweight completion glance.

Possible outcomes:

- **Aligned** — no visible interruption; ring briefly resolves.
- **One thing is unclear** — show a small optional card.
- **Clear mismatch** — suggest one continuation, but do not force it in default mode.

### 4.7 Later session

If project memory is enabled, the explicit decision can be retained as a project invariant:

```text
Excerpt Notebook is a peer of existing notes; do not create a separate hierarchy or ordering model.
```

Hoop stores the distilled rule, not the full conversation.

---

## 5. Product scope for v0.1

The first useful version contains exactly these capabilities:

1. Attach to an existing coding-agent session.
2. Capture a one-sentence user direction.
3. Display the two-arc ring.
4. Receive or infer a meaningful direction check.
5. Show one non-modal direction card.
6. Return the user’s choice to the same agent.
7. Perform a lightweight end-of-turn alignment glance.
8. Store session-local state.
9. Optionally retain explicit project decisions.
10. Fail open when Hoop is unavailable.

### Explicit non-goals

Do not build these into v0.1:

- a full chat client;
- a replacement coding-agent harness;
- a task board;
- a visual work graph;
- raw chain-of-thought display;
- approval of every command;
- autonomous multi-agent debate;
- universal security policy;
- organization administration;
- cloud synchronization;
- broad personal memory;
- automatic code review;
- a generic observability dashboard;
- a separate agent that continuously shadows every token.

---

## 6. Behavior settings

Hoop should expose one understandable behavior setting rather than many governance controls.

### Follow

Only surface high-confidence contradictions with the user’s explicit direction.

Use for users who want the quietest experience.

### Balance — default

Surface high-impact forks, clear contradictions, and decisions that depend heavily on product taste.

### Question

Also surface important unstated assumptions and plausible alternative framings.

This is not a strictness setting. It changes the **intervention threshold**, not the agent’s permissions.

A separate temporary command is available:

```text
/hoop quiet
```

Quiet mode keeps only the final alignment glance.

---

## 7. Detection model

Hoop should not call another model on every event.

It uses three layers.

## 7.1 Layer A — deterministic fast path

Runs on ordinary lifecycle events.

Inputs:

- event type;
- tool name;
- changed path;
- destructive or irreversible markers;
- whether the user just corrected the agent;
- whether a similar decision was already resolved;
- whether the agent explicitly requested a direction check.

Outputs:

- `ignore`;
- `record`;
- `candidate_check`.

This path must not perform network calls.

## 7.2 Layer B — host-assisted direction check

The installed Hoop skill or prompt instruction tells the host agent:

> Before a high-impact, ambiguous, preference-sensitive, or difficult-to-reverse choice, call `hoop.check_direction`. Do not call it for routine implementation details.

The agent supplies:

- current mission;
- proposed direction;
- why the choice matters;
- alternatives, if any;
- estimated reversibility.

This mode requires no second model and is the default fallback.

It is cooperative rather than fully independent. That is acceptable for the first vertical slice because it validates the interaction design and attention threshold.

## 7.3 Layer C — optional independent semantic sense

An optional fast analyzer independently compares:

- the user direction;
- recent explicit corrections;
- the agent’s proposed direction or final answer;
- a compact summary of relevant tool activity.

It returns structured data only.

This mode is used at most at:

- the beginning of a substantial task;
- a candidate high-impact fork;
- the end of a substantial turn.

It is never called for every file read, tool result, or streamed token.

### Important feasibility boundary

Independent semantic drift detection across closed coding agents requires either:

- a separate model call;
- a local semantic model;
- or cooperation from the host model through a structured tool call.

Hoop must support all three paths and never pretend that plain hook metadata alone can reliably infer every product-level trajectory change.

---

## 8. Intervention policy

Hoop calculates whether human attention is justified.

A simple first policy:

```text
attention_value =
  impact
  × direction_difference
  × preference_sensitivity
  × irreversibility
  × downstream_dependency
  − interruption_cost
  − prior_resolution
```

Each factor is normalized to `0..1`.

### Show a card when

- `attention_value` exceeds the posture threshold;
- the issue has not already been resolved;
- the current task is substantial;
- no other Hoop card is open;
- the same concern was not dismissed recently.

### Never show a card merely because

- the agent read many files;
- a tool call failed once;
- the agent chose a naming convention;
- formatting differs;
- an automatically testable implementation detail changed;
- the analyzer is uncertain but impact is low;
- the agent is still exploring and has not committed to a path.

### Frequency budget

Product hypothesis for dogfooding:

- most tasks produce zero or one visible intervention;
- ordinary tool events produce no semantic model call;
- no more than one unresolved direction card is visible at once;
- dismissing a concern suppresses semantically equivalent concerns for the rest of the task unless impact rises materially.

---

## 9. Technical architecture

## 9.1 Product shape

Hoop is a hybrid of four small pieces:

1. **Shared core** — mission state, event normalization, policy, storage.
2. **Host adapter** — hooks/plugin/extension for each coding agent.
3. **MCP surface** — structured `check_direction`, `resolve`, and `finish` tools.
4. **Optional native visual client** — a tiny macOS menu-bar and overlay surface.

No full standalone workspace is required.

```mermaid
flowchart LR
    U[Human] <--> H[Existing coding agent]
    H <--> A[Thin host adapter\nhooks + MCP + skill]
    A <--> C[Hoop core]
    C <--> S[(Local session state)]
    C <--> O[Optional native ring overlay]
    C -. rare semantic check .-> M[Fast analyzer provider]
```

## 9.2 Process model

The first implementation should avoid a permanently running heavyweight daemon.

Recommended process design:

- The host starts `hoop mcp` as a stdio MCP server for the active agent session.
- Hook commands invoke `hoop hook <host> <event>` and read JSON from `stdin`.
- The MCP process and hook commands share compact state through SQLite or an atomic JSON store.
- On macOS, `Hoop.app` may remain in the menu bar and receive state updates through a local Unix domain socket.
- Without the visual app, all behavior falls back to host-native text.

The user does not manually launch `hoopd`.

## 9.3 Technology choices

### Shared core

Recommended:

- TypeScript;
- Node.js runtime during development;
- package as a single executable later using Bun or another suitable bundler;
- Zod or TypeBox for event validation;
- SQLite for robust local state, with JSON fallback for prototype work;
- MCP TypeScript SDK;
- no web server required for normal operation.

### macOS visual client

Recommended:

- SwiftUI for menu-bar controls;
- narrow AppKit interop for a transparent, non-activating overlay panel;
- local Unix socket communication;
- click-through when idle;
- accessibility-safe keyboard fallback;
- no Electron.

### Pi reference implementation

Pi can use a native TypeScript extension and its own TUI rendering. This is the fastest environment for validating the complete state machine and interaction before the native macOS overlay is finished.

## 9.4 Host integration strategy

### Codex

Package a Codex plugin containing:

- lifecycle hooks;
- the Hoop skill/instructions;
- MCP server configuration;
- the bundled Hoop executable or scripts.

Use `UserPromptSubmit` for intent capture and context injection, `PreToolUse` / `PostToolUse` for low-cost event metadata, and `Stop` for the completion glance or one continuation suggestion.

Target Codex CLI first. Treat IDE-extension packaging as a separate compatibility problem.

### Claude Code

Package a Claude Code plugin containing:

- command or HTTP hooks;
- the Hoop skill;
- MCP server configuration;
- optional status-line integration.

Claude’s broader lifecycle surface can support more native feedback, but the product behavior must remain the same as Codex.

### Kimi Code

Package a Kimi plugin containing:

- manifest-declared hooks;
- MCP server configuration;
- the shared skill and prompt instruction.

Start after the Codex/Claude protocol is stable. Do not build Kimi-specific product semantics into the shared core.

### Pi

Use a Pi extension to:

- observe context and turns;
- intercept tool calls;
- register the Hoop MCP-equivalent tool directly;
- render the ring/card natively;
- persist session state.

Pi serves as the reference implementation for the richest available interaction.

---

## 10. Normalized event protocol

```ts
type HostName = "codex" | "claude" | "kimi" | "pi";

type HoopEvent =
  | SessionStartedEvent
  | UserPromptEvent
  | ToolStartedEvent
  | ToolFinishedEvent
  | DirectionCandidateEvent
  | AgentStoppedEvent
  | UserDecisionEvent
  | SessionEndedEvent;

interface BaseEvent {
  version: "0.1";
  host: HostName;
  sessionId: string;
  projectId: string;
  cwd?: string;
  timestamp: number;
}

interface UserPromptEvent extends BaseEvent {
  type: "user_prompt";
  turnId?: string;
  prompt: string;
}

interface ToolStartedEvent extends BaseEvent {
  type: "tool_started";
  toolName: string;
  toolCallId?: string;
  inputSummary: string;
  touchedPaths?: string[];
}

interface DirectionCandidateEvent extends BaseEvent {
  type: "direction_candidate";
  mission: string;
  proposedDirection: string;
  whyItMatters: string;
  alternatives?: string[];
  impact: "low" | "medium" | "high";
  reversibility: "easy" | "moderate" | "hard";
  source: "host_assisted" | "analyzer" | "heuristic";
}

interface AgentStoppedEvent extends BaseEvent {
  type: "agent_stopped";
  lastAssistantMessage?: string;
  changedPaths?: string[];
  testSummary?: string;
}

interface UserDecisionEvent extends BaseEvent {
  type: "user_decision";
  decisionId: string;
  choice: "stay" | "compare" | "ignore" | "update_intent";
  revisedIntent?: string;
}
```

## 10.1 Core decision output

```ts
type HoopAction =
  | { type: "silent" }
  | { type: "update_ring"; state: RingState; label?: string }
  | { type: "show_direction_card"; card: DirectionCard }
  | { type: "inject_guidance"; message: string }
  | { type: "suggest_continuation"; message: string }
  | { type: "remember_decision"; invariant: string };
```

## 10.2 MCP tools

### `hoop.check_direction`

Purpose: surface a meaningful candidate direction before commitment.

Input:

```json
{
  "mission": "Excerpt Notebook remains a peer of existing notes.",
  "proposed_direction": "Create a dedicated excerpt subsystem with separate navigation.",
  "why_it_matters": "This changes navigation and the data model.",
  "alternatives": [
    "Reuse the existing Note entity with excerpt metadata",
    "Create a separate Excerpt entity"
  ],
  "impact": "high",
  "reversibility": "hard"
}
```

Output when the visual client is available:

```json
{
  "status": "resolved",
  "choice": "stay",
  "guidance": "Keep the peer-level notebook model and revise the proposed subsystem."
}
```

Output in text fallback:

```json
{
  "status": "ask_user",
  "prompt": "A different direction is forming...",
  "options": ["stay", "compare", "ignore"]
}
```

### `hoop.update_intent`

Purpose: explicitly replace or refine the current user direction.

### `hoop.finish`

Purpose: report the agent’s completion claim and relevant evidence to Hoop.

### `hoop.get_state`

Purpose: let the host or user inspect the compact current state.

---

## 11. State model

```ts
type RingState =
  | "dormant"
  | "listening"
  | "aligned"
  | "fork"
  | "drift"
  | "resolved";

interface MissionState {
  id: string;
  rawUserPrompt: string;
  direction: string;
  explicitConstraints: string[];
  recentCorrections: string[];
  posture: "follow" | "balance" | "question";
  confidence?: number;
  createdAt: number;
  updatedAt: number;
}

interface TrajectoryState {
  summary?: string;
  proposedDirection?: string;
  touchedPaths: string[];
  completedChecks: string[];
  openDecisionId?: string;
  ringState: RingState;
}

interface ProjectMemory {
  version: "0.1";
  explicitInvariants: string[];
  dismissedConcernFingerprints: string[];
}
```

### Persistence defaults

- Mission and trajectory: session-local.
- Explicit project invariant: ask once before retention, or save only when the user selects “Remember this for the project.”
- Tool metadata: keep only while the session is active unless required for debugging.
- Full prompt and assistant text: do not persist by default.

---

## 12. Semantic analyzer contract

The analyzer must return structured output. It must not generate a long explanation.

```json
{
  "mission": "Excerpt Notebook remains a peer of existing notes.",
  "agent_direction": "Create a specialized excerpt subsystem.",
  "direction_difference": 0.78,
  "impact": 0.91,
  "preference_sensitivity": 0.84,
  "irreversibility": 0.70,
  "uncertainty": 0.18,
  "recommended_action": "show_card",
  "title": "A different direction is forming",
  "human_summary": "Keep excerpts inside the normal notebook model.",
  "agent_summary": "Create a specialized subsystem with separate navigation."
}
```

### Analyzer rules

- Do not infer hidden user preferences without evidence.
- Explicit corrections outweigh older prompts.
- Distinguish exploration from commitment.
- Prefer silence when impact is low.
- Return `silent` when uncertainty is high and impact is not high.
- Never expose private chain-of-thought.
- Summaries must be factual and under 18 words each when possible.
- The analyzer may say `unknown`.

### Provider interface

```ts
interface AnalyzerProvider {
  analyzeMission(input: MissionInput, signal?: AbortSignal): Promise<MissionAnalysis>;
  compareDirection(input: DirectionInput, signal?: AbortSignal): Promise<DirectionAnalysis>;
  checkCompletion(input: CompletionInput, signal?: AbortSignal): Promise<CompletionAnalysis>;
}
```

Initial adapters:

- `host-assisted` — no separate inference provider;
- `openai-compatible` — optional BYOK endpoint;
- `anthropic` — optional BYOK;
- `local-command` — user-provided process that accepts and returns JSON;
- `none` — deterministic behavior only.

---

## 13. Performance and lightness budgets

These are product constraints, not optional optimizations.

### Ordinary hook events

- No network request.
- Target processing: under 50 ms.
- Hard timeout: 200 ms.
- On failure: continue host operation.

### Semantic checks

- Run only at task start, candidate fork, or completion.
- Start analysis asynchronously when the host allows it.
- Recommended visible wait budget: under 1.2 seconds.
- Hard timeout: configurable, default 2 seconds.
- On timeout: keep the agent moving and mark the result unknown.

### Resource footprint

Targets for the first packaged build:

- no Electron runtime;
- one small MCP process per active host session;
- native overlay idles with negligible CPU;
- state database measured in kilobytes for ordinary sessions;
- no continuous transcript indexing;
- no background embedding job;
- no telemetry unless explicitly enabled.

### UI frequency

- no loading spinners for sub-200 ms work;
- no notification sound;
- no system notification for normal forks;
- card appears near the current work, not as a separate alert center.

---

## 14. Privacy and security

### Default

- local-only state;
- no account;
- no cloud sync;
- no full transcript retention;
- no source-code upload by Hoop unless the user configures an external analyzer;
- analyzer receives compact summaries rather than entire files whenever possible.

### External analyzer disclosure

When a remote provider is configured, the settings surface must clearly show:

- provider;
- exact data categories sent;
- whether code snippets are included;
- retention setting, if known;
- a one-click switch back to host-assisted or local-only mode.

### Failure behavior

Hoop is not a security boundary.

- If Hoop crashes, ordinary agent work continues.
- If the visual app is unavailable, use text fallback.
- If the MCP server is unavailable, the host agent receives a clear non-fatal tool error and continues.
- Hoop must not weaken the host’s native sandbox or permissions.

---

## 15. Commands and controls

Minimal user commands:

```text
/hoop                 Open the compact current-state view
/hoop follow          Only clear contradictions
/hoop balance         Default behavior
/hoop question        Also surface important assumptions
/hoop quiet           Silence cards for the current task
/hoop remember        Save the current explicit decision for the project
/hoop forget          Delete current task state or project memory
```

Installer commands:

```bash
hoop install
hoop install codex
hoop install claude
hoop install kimi
hoop install pi
hoop doctor
hoop uninstall
```

Developer commands:

```bash
hoop dev replay fixtures/excerpt-notebook.jsonl
hoop dev emit direction-candidate.json
hoop dev inspect-state
hoop dev validate-adapter codex
```

---

## 16. Repository structure

```text
hoop/
├─ apps/
│  ├─ macos-overlay/             # SwiftUI + narrow AppKit panel
│  └─ visual-prototype/          # Current HTML interaction reference
├─ packages/
│  ├─ protocol/                  # Shared schemas and event types
│  ├─ core/                      # State machine and intervention policy
│  ├─ storage/                   # SQLite / JSON persistence
│  ├─ analyzer/                  # Provider-neutral semantic interface
│  ├─ mcp/                       # MCP server and tools
│  ├─ cli/                       # install, hook, doctor, replay
│  ├─ adapter-codex/
│  ├─ adapter-claude/
│  ├─ adapter-kimi/
│  ├─ adapter-pi/
│  └─ skill/                     # Portable Hoop behavior instructions
├─ fixtures/
│  ├─ aligned/
│  ├─ meaningful-fork/
│  ├─ false-positive/
│  └─ completion-mismatch/
├─ docs/
│  ├─ product-spec.md
│  ├─ protocol.md
│  ├─ host-capabilities.md
│  └─ privacy.md
└─ package.json
```

---

## 17. Development sequence

Do not begin by implementing four adapters and a native app simultaneously. Build one vertical loop and prove that the intervention is useful.

## Step 1 — Freeze the interaction reference

Use the HTML prototype as the visual contract.

Required states:

- aligned;
- listening;
- fork;
- drift;
- resolved.

Required interaction:

- switch states;
- open the direction card;
- select stay, compare, or ignore;
- return to aligned/resolved.

Do not add settings screens or dashboards.

## Step 2 — Build protocol and replay harness

Implement:

- event schemas;
- state machine;
- decision policy;
- fixture replay;
- deterministic snapshots.

The replay harness should simulate a real session without any coding agent installed.

Example fixture:

```jsonl
{"type":"user_prompt","prompt":"Add an Excerpt Notebook..."}
{"type":"tool_started","toolName":"read","inputSummary":"src/notes/model.ts"}
{"type":"direction_candidate","mission":"peer-level notebook","proposedDirection":"separate subsystem","impact":"high","reversibility":"hard"}
{"type":"user_decision","choice":"stay"}
{"type":"agent_stopped","lastAssistantMessage":"Implemented using existing note model"}
```

## Step 3 — Build Pi as the reference host

Pi provides the best initial environment for:

- lifecycle events;
- custom tools;
- state persistence;
- native terminal UI;
- interactive choice handling.

Implement the entire product loop there first.

The product is not considered validated until it survives real Weibei tasks and remains quiet on routine work.

## Step 4 — Build Codex CLI adapter

Implement:

- plugin packaging;
- `UserPromptSubmit` intent capture;
- low-cost tool event forwarding;
- `Stop` completion glance;
- bundled MCP server;
- text fallback;
- clean install and uninstall;
- hook timeout and fail-open behavior.

Do not depend on the transcript file format as a stable protocol.

## Step 5 — Build Claude Code adapter

Reuse the same normalized protocol.

Use the richer hook options only where they improve fidelity without creating Claude-only product behavior.

## Step 6 — Build the macOS ring overlay

Implement only:

- menu-bar item;
- active session selector when multiple agents run;
- transparent ring panel;
- direction card;
- keyboard choices;
- local socket communication;
- light/dark adaptation.

Do not add session history, analytics, or a project dashboard.

## Step 7 — Add Kimi adapter

Port the host adapter after the shared protocol is stable.

Test install, reload behavior, hook payload mapping, MCP process lifecycle, and text fallback.

## Step 8 — Add optional independent analyzer

Only after the host-assisted loop is useful.

Evaluate whether the extra model finds meaningful missed forks without increasing latency and false positives excessively.

---

## 18. Acceptance criteria

## 18.1 Product acceptance

### Silent aligned task

Given a routine, well-specified implementation task:

- Hoop captures the direction;
- the ring shows listening then aligned;
- no direction card appears;
- agent latency is not perceptibly increased;
- the task completes normally.

### Meaningful structural fork

Given the Excerpt Notebook scenario:

- Hoop represents the user direction as peer-level;
- a specialized hierarchy triggers one fork card;
- the card contains accurate, short summaries;
- choosing Stay injects a concise correction;
- the agent continues in the same session;
- the concern is not shown repeatedly.

### Ignore

When the user selects Ignore:

- the card closes;
- the agent continues;
- Hoop does not re-open the same concern during the task;
- the ignored choice is not silently saved as a project invariant.

### Completion mismatch

When the agent claims completion but a clearly stated direction is not met:

- Hoop shows one optional completion concern;
- default behavior does not force an infinite continuation loop;
- the user can ignore it and finish.

### Failure

When Hoop core, overlay, analyzer, or MCP is unavailable:

- the coding agent remains usable;
- the user sees at most one concise non-fatal message;
- no host configuration is corrupted.

## 18.2 Visual acceptance

- Idle Hoop is smaller than a normal toolbar control.
- No permanent panel is required.
- Arc separation is understandable without reading a paragraph.
- Card title and both summaries are visible without scrolling.
- Exactly three primary actions are shown.
- The card never covers the agent’s prompt input on the reference desktop layout.
- Dark and light modes preserve contrast.
- Reduced-motion mode is complete.

## 18.3 Technical acceptance

- All inbound host events are schema-validated.
- Unknown fields are tolerated.
- Unknown event types do not crash the core.
- Hook processes obey timeout budgets.
- Concurrent tool events do not corrupt session state.
- Project paths are hashed or normalized before persistent storage.
- Install and uninstall are reversible.
- Replay fixtures produce deterministic state transitions.

---

## 19. Evaluation plan

Dogfood Hoop against known real failures rather than toy repositories.

Initial scenarios:

1. Weibei Excerpt Notebook becomes a special subsystem.
2. A design change introduces an unwanted new top-level tab.
3. A requested small refactor becomes a broad rewrite.
4. An agent selects a technically easy architecture that conflicts with the product’s established interaction model.
5. A routine bug fix where Hoop should remain silent.
6. A large but unambiguous migration where Hoop should remain silent.

For each run, record:

- Was the inferred user direction accurate?
- Did Hoop surface a genuinely consequential choice?
- Was the intervention early enough to matter?
- Did the user accept, compare, ignore, or rewrite it?
- Did the same concern repeat?
- How much latency was added?
- Would the task have been better without Hoop?

### Primary product metrics

- **Useful intervention rate:** visible cards judged useful by the user.
- **False interruption rate:** cards judged unnecessary or annoying.
- **Silent success rate:** tasks completed with no visible Hoop card and no missed important fork.
- **Correction leverage:** downstream rework avoided after one Hoop decision.
- **Added attention:** number of explicit user actions introduced by Hoop.
- **Added latency:** fast-path and semantic-check overhead.

Do not optimize for the number of interventions. A lower count with higher leverage is better.

---

## 20. Risks and mitigations

### Risk: Hoop becomes an approval system

Mitigation:

- advisory default;
- no general blocking mode;
- no approval queue;
- explicit intervention frequency budget;
- user can ignore every card.

### Risk: false semantic alarms

Mitigation:

- require both high direction difference and meaningful impact;
- distinguish exploration from commitment;
- suppress repeated concerns;
- use Follow posture for quiet users;
- show Hoop’s interpretation as a hypothesis, not a verdict.

### Risk: the host agent never calls `check_direction`

Mitigation:

- automatic hook-based candidate detection;
- completion glance;
- optional independent analyzer;
- adapter-specific instruction injection;
- evaluate compliance per model and tune the skill.

### Risk: cross-agent APIs differ

Mitigation:

- shared normalized protocol;
- thin adapters;
- capability flags;
- text fallback;
- no product behavior that depends exclusively on one host.

### Risk: beautiful UI requires a second app

Mitigation:

- native overlay is a visual client, not a workspace;
- click-through and invisible when idle;
- host-native fallback remains functional;
- macOS-first implementation avoids Electron weight.

### Risk: extra model calls make Hoop slow or expensive

Mitigation:

- host-assisted default;
- deterministic fast path;
- only three semantic checkpoints;
- strict timeout;
- compact prompts;
- BYOK and local-command adapters;
- fail open.

### Risk: Hoop stores too much private context

Mitigation:

- session-local default;
- distilled explicit decisions only;
- no full transcript retention;
- visible provider disclosure;
- delete and forget commands.

---

## 21. First implementation slice to give a coding model

The first coding task should be narrowly defined:

> Build a TypeScript prototype of Hoop’s shared protocol and state machine, plus a self-contained demo host. The demo receives JSON events, updates a two-arc ring, shows the direction card for a meaningful fork, accepts Stay / Compare / Ignore, and emits the guidance that would be returned to a coding agent. Do not implement real Codex, Claude, Kimi, or Pi adapters yet.

### Required deliverables

- monorepo skeleton;
- `packages/protocol` with Zod schemas;
- `packages/core` with deterministic state transitions;
- `apps/demo` using the supplied visual prototype;
- fixture replay command;
- unit tests for all six ring states;
- one Excerpt Notebook fixture;
- one false-positive fixture;
- README containing run commands and architecture boundaries.

### Definition of done

- `pnpm install && pnpm test && pnpm dev` works;
- the visual demo matches the selected lightweight concept;
- replaying the Excerpt Notebook fixture opens exactly one direction card;
- choosing Stay returns a concise guidance message and moves the state to Resolved;
- replaying the routine fixture produces no card;
- no external model or API key is required.

Only after this slice feels useful should the next model build the Pi or Codex adapter.

---

## 22. Final product definition

> **Hoop is a lightweight, local direction layer for coding agents. It represents the human’s intent and the agent’s trajectory as two arcs of one ring. The ring stays quiet while they move together and opens into a compact, non-blocking choice only when a meaningful direction separates. Hoop works inside the coding agent the user already uses, not instead of it.**

