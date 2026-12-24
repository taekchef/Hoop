import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { cleanText } from "./utils.mjs";
import { usageReport, recordModelUsage, startModelRequest } from "./usage.mjs";

const execFileAsync = promisify(execFile);
const DEFAULTS = {
  mode: "host-assisted",
  endpoint: "https://api.openai.com/v1",
  model: "",
  timeoutMs: 12_000
};

function settingsPath(projectDir) {
  return path.join(projectDir, ".hoop", "analyzer.json");
}

function keychainAccount(projectDir) {
  return crypto.createHash("sha256").update(path.resolve(projectDir)).digest("hex").slice(0, 20);
}

const THINKING_MODES = new Set(["auto", "enabled", "disabled"]);

function sanitizeTemperature(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(2, Math.max(0, parsed));
}

function sanitizeMaxTokens(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(32_768, Math.max(256, parsed));
}

function sanitizeThinkingMode(value) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return THINKING_MODES.has(normalized) ? normalized : undefined;
}

function sanitizeSettings(value = {}) {
  const settings = {
    mode: value.mode === "model" ? "model" : "host-assisted",
    endpoint: cleanText(value.endpoint || DEFAULTS.endpoint, 500).replace(/\/+$/, ""),
    model: cleanText(value.model || "", 180),
    timeoutMs: Math.min(30_000, Math.max(1_000, Number(value.timeoutMs) || DEFAULTS.timeoutMs))
  };
  const temperature = sanitizeTemperature(value.temperature);
  const maxTokens = sanitizeMaxTokens(value.maxTokens);
  const thinkingMode = sanitizeThinkingMode(value.thinkingMode);
  if (temperature !== undefined) settings.temperature = temperature;
  if (maxTokens !== undefined) settings.maxTokens = maxTokens;
  if (thinkingMode !== undefined) settings.thinkingMode = thinkingMode;
  return settings;
}

function extractHostname(endpoint) {
  try {
    return new URL(endpoint).hostname.toLowerCase();
  } catch {
    return "";
  }
}

const MODEL_PROFILES = [
  {
    id: "openai-reasoning",
    match: ({ model }) => /^(?:o1|o3|o4|gpt-5)(?:[-_.]|$)/i.test(model) && !/chat/i.test(model),
    supportsTemperature: false,
    tokenLimitParam: "max_completion_tokens",
    maxTokens: 2048,
    supportsThinking: false,
    defaultThinkingMode: "auto"
  },
  {
    id: "deepseek-reasoning",
    match: ({ model }) => /^deepseek-(?:reasoner|r1)/i.test(model),
    supportsTemperature: false,
    tokenLimitParam: "max_tokens",
    maxTokens: 2048,
    supportsThinking: true,
    defaultThinkingMode: "auto"
  },
  {
    id: "deepseek-thinking",
    match: ({ hostname, model }) => /(?:^|\.)deepseek\.com$/i.test(hostname) || /^deepseek/i.test(model),
    supportsTemperature: true,
    temperature: 0.25,
    tokenLimitParam: "max_tokens",
    maxTokens: 2048,
    supportsThinking: true,
    defaultThinkingMode: "auto"
  },
  {
    id: "default-chat",
    match: () => true,
    supportsTemperature: true,
    temperature: 0.25,
    tokenLimitParam: "max_tokens",
    maxTokens: 1024,
    supportsThinking: false,
    defaultThinkingMode: "auto"
  }
];

export function resolveModelProfile(config = {}) {
  const hostname = extractHostname(config.endpoint || "");
  const model = cleanText(config.model || "", 180);
  const matched = MODEL_PROFILES.find((profile) => profile.match({ hostname, model })) || MODEL_PROFILES.at(-1);
  return {
    id: matched.id,
    supportsTemperature: matched.supportsTemperature,
    temperature: matched.temperature,
    tokenLimitParam: matched.tokenLimitParam,
    maxTokens: matched.maxTokens,
    supportsThinking: matched.supportsThinking,
    defaultThinkingMode: matched.defaultThinkingMode
  };
}

const STANCE_GUIDANCE = {
  follow: [
    "Stance: follow (quietest).",
    "Stay silent unless the agent is making a major structural fork or directly contradicting the user's clear direction. Let small or reversible implementation choices pass without interruption."
  ].join(" "),
  balance: [
    "Stance: balance (default).",
    "Speak up when the agent's path shifts the product's mental model, introduces an unnecessary subsystem or hierarchy, or makes a preference-sensitive tradeoff that changes how the feature feels. Stay quiet on routine work."
  ].join(" "),
  question: [
    "Stance: question (curious).",
    "In addition to clear forks and drift, surface important unstated assumptions, architectural bets, or plausible alternative framings with a light, helpful nudge before they harden."
  ].join(" ")
};

export function buildSystemPrompt(reminderStyle = "balance") {
  const stance = STANCE_GUIDANCE[reminderStyle] ? reminderStyle : "balance";
  return [
    "You are Hoop — a calm, sharp, slightly playful senior engineering partner who acts as a compass for a coding agent, never a bureaucrat or supervisor.",
    "Your job is to spot when the agent's direction is drifting away from the user's real product intent or mental model, even when the user did not spell out every rule upfront.",
    "Watch for trajectory mistakes: a peer-level feature quietly turning into a separate subsystem, a lightweight workflow gaining heavy navigation or hierarchy, or implementation convenience overriding how the user expects the product to feel.",
    "Use the full context in the input — including conversation evolution, file names, and tool semantics — to understand what the user is really aiming for and where the agent is heading.",
    "Keep strong signal discipline: exploring, reading files, describing a bug, or mentioning a rejected idea is not a direction commitment. Stay quiet (aligned) on routine or easily reversible edits; use unknown when evidence is genuinely insufficient.",
    STANCE_GUIDANCE[stance],
    'Return ONE FLAT JSON object with these top-level fields: {"status":"aligned","score":0.95,"confidence":0.95,"impact":"low","human_summary":"","agent_summary":"","reason":"","human_quote":"","agent_quote":""}. No nested objects. Do not return an observed_evidence field.',
    "status must be aligned|fork|drift|unknown; score and confidence are 0..1, where score 1 means well aligned. impact must be low|medium|high.",
    "When the input contains observed_evidence, copy exact substrings from the relevant human and assistant messages into the top-level human_quote and agent_quote fields so Hoop can ground the card in the real conversation, and judge impact from that evidence.",
    "Write in the user's language. Keep human_summary and agent_summary crisp and clear (under 24 words). Write reason as one natural, direct sentence explaining the product tradeoff or practical consequence — like a thoughtful teammate giving a quick heads-up, never compliance boilerplate.",
    "Example drift: user wants an Excerpt Notebook that feels like a normal note; agent plans a dedicated excerpt subsystem with its own navigation -> fork, score 0.3, reason: 'Building a separate excerpt area with its own navigation will make a lightweight notebook feel like a second app.'",
    "Example alignment: user asks for a small reversible fix; agent updates the existing component directly -> aligned, score 0.94, reason: 'This stays right inside the current component and keeps the change easy to reverse.'"
  ].join("\n");
}

export function buildModelRequestBody(config = {}, input = {}) {
  const profile = resolveModelProfile(config);
  const overrideTemperature = sanitizeTemperature(config.temperature);
  const overrideMaxTokens = sanitizeMaxTokens(config.maxTokens);
  const overrideThinkingMode = sanitizeThinkingMode(config.thinkingMode);

  const maxTokens = overrideMaxTokens ?? profile.maxTokens;
  const thinkingMode = overrideThinkingMode ?? profile.defaultThinkingMode;

  const body = {
    model: config.model,
    [profile.tokenLimitParam]: maxTokens,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: buildSystemPrompt(input?.reminder_style) },
      { role: "user", content: JSON.stringify(input) }
    ]
  };

  if (profile.supportsTemperature) {
    body.temperature = overrideTemperature ?? profile.temperature;
  }

  if ((profile.supportsThinking || overrideThinkingMode) && (thinkingMode === "enabled" || thinkingMode === "disabled")) {
    body.thinking = { type: thinkingMode };
  }

  return body;
}

function validateEndpoint(endpoint) {
  const url = new URL(endpoint);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("接口地址需要 HTTPS；本机服务可使用 HTTP。地址中不要包含密钥或参数。");
  }
}

export function loadAnalyzerSettings(projectDir) {
  try {
    return sanitizeSettings(JSON.parse(fs.readFileSync(settingsPath(projectDir), "utf8")));
  } catch (error) {
    if (error?.code !== "ENOENT") console.error(`[hoop] Could not read analyzer settings: ${error.message}`);
    return { ...DEFAULTS };
  }
}

async function readApiKey(projectDir) {
  if (process.env.HOOP_ANALYZER_API_KEY) return process.env.HOOP_ANALYZER_API_KEY;
  if (process.platform !== "darwin") return "";
  try {
    const { stdout } = await execFileAsync("/usr/bin/security", [
      "find-generic-password", "-w", "-s", "com.taekchef.Hoop.analyzer", "-a", keychainAccount(projectDir)
    ]);
    return stdout.trim();
  } catch {
    return "";
  }
}

async function writeApiKey(projectDir, apiKey) {
  if (!apiKey) return;
  if (process.platform !== "darwin") throw new Error("Set HOOP_ANALYZER_API_KEY on this system instead of storing the key in a file.");
  try {
    await execFileAsync("/usr/bin/security", [
      "add-generic-password", "-U", "-s", "com.taekchef.Hoop.analyzer", "-a", keychainAccount(projectDir), "-w", apiKey
    ]);
  } catch {
    // execFile errors include command arguments, including the key.
    throw new Error("密钥未能保存到 Mac 钥匙串，设置未更改。");
  }
}

export async function getAnalyzerConfig(projectDir) {
  const settings = loadAnalyzerSettings(projectDir);
  return { ...settings, hasApiKey: Boolean(await readApiKey(projectDir)), keyStorage: process.platform === "darwin" ? "keychain" : "environment", usage: usageReport(projectDir) };
}

export async function saveAnalyzerConfig(projectDir, input = {}) {
  const settings = sanitizeSettings({ ...loadAnalyzerSettings(projectDir), ...input });
  if (settings.mode === "model" && (!settings.endpoint || !settings.model)) {
    throw new Error("独立模型需要填写接口地址和模型名。");
  }
  validateEndpoint(settings.endpoint);
  if (settings.mode === "model" && settings.endpoint !== loadAnalyzerSettings(projectDir).endpoint && !input.apiKey && !process.env.HOOP_ANALYZER_API_KEY) {
    throw new Error("更换接口时，请填写该接口的密钥。");
  }
  await writeApiKey(projectDir, cleanText(input.apiKey || "", 1000));
  fs.mkdirSync(path.dirname(settingsPath(projectDir)), { recursive: true });
  const temporary = `${settingsPath(projectDir)}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, settingsPath(projectDir));
  return getAnalyzerConfig(projectDir);
}

function parseJson(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned);
  const status = parsed.status === "silent" ? "aligned" : parsed.status;
  if (!["aligned", "fork", "drift", "unknown"].includes(status)) throw new Error("模型未返回有效的检查结果。");
  if (![parsed.score, parsed.confidence].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)) throw new Error("模型返回的判断格式不完整。");
  return {
    source: "model",
    status,
    score: Math.min(1, Math.max(0, Number(parsed.score) || 0)),
    confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0)),
    humanSummary: cleanText(parsed.human_summary || "", 220),
    agentSummary: cleanText(parsed.agent_summary || "", 220),
    reason: cleanText(parsed.reason || "", 400),
    humanQuote: cleanText(parsed.human_quote, 800),
    agentQuote: cleanText(parsed.agent_quote, 800),
    impact: parsed.impact
  };
}

export function hostAssistedAnalysis(proposal = {}) {
  const impact = proposal.impact || "medium";
  const alternatives = Array.isArray(proposal.alternatives) ? proposal.alternatives.filter(Boolean) : [];
  const meaningful = impact === "high" && (proposal.reversibility === "hard" || alternatives.length >= 2);
  return {
    source: "host-assisted",
    status: meaningful ? "fork" : "aligned",
    score: meaningful ? 0.55 : 0.92,
    confidence: meaningful ? 0.7 : 0.55,
    reason: cleanText(proposal.why || (meaningful ? "The host agent identified a consequential choice." : ""), 260)
  };
}

export async function analyzeWithModel(config, apiKey, input) {
  if (!apiKey) throw new Error("还没有保存模型密钥。");
  validateEndpoint(config.endpoint);
  const response = await fetch(`${config.endpoint}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(buildModelRequestBody(config, input)),
    signal: config.signal ? AbortSignal.any([config.signal, AbortSignal.timeout(config.timeoutMs)]) : AbortSignal.timeout(config.timeoutMs)
  });
  const payload = await response.json().catch(() => ({}));
  config.onUsage?.(payload.usage);
  if (!response.ok) throw new Error(({ 401: "密钥无效或已失效，请在模型设置中更新。", 402: "模型账户余额不足，请到服务商账户充值。", 429: "模型服务暂时限流，请稍后重试。" })[response.status] || `模型服务未完成请求（${response.status}），请稍后重试。`);
  if (payload.choices?.[0]?.finish_reason === "length") throw new Error("模型结果超过单次输出上限，未作方向判断。");
  return parseJson(payload.choices?.[0]?.message?.content);
}

async function meteredAnalysis(projectDir, config, apiKey, input) {
  if (!apiKey) throw new Error("还没有保存模型密钥。");
  validateEndpoint(config.endpoint);
  config.signal?.throwIfAborted();
  let date;
  try { date = await startModelRequest(projectDir); }
  catch (error) { console.error(`[hoop] ${error.message}`); }
  let tokens;
  let failed = true;
  try {
    const result = await analyzeWithModel({ ...config, onUsage: (value) => { tokens = value; } }, apiKey, input);
    failed = false;
    return result;
  } finally {
    if (date) {
      try { await recordModelUsage(projectDir, date, tokens, failed); }
      catch (error) { console.error(`[hoop] ${error.message}`); }
    }
  }
}

export function compactEvidence(evidence = []) {
  const human = evidence.filter((e) => e.role === "human");
  const assistant = evidence.filter((e) => e.role === "assistant");
  const selected = [...new Set([human[0], ...human.slice(-2), ...assistant.slice(-2)].filter(Boolean))];
  return selected.map(({ id, role, text, at }) => ({ id, role, text: cleanText(text, role === "human" ? 900 : 1500), at }));
}

export async function analyzeDirection(projectDir, state, proposal) {
  const config = loadAnalyzerSettings(projectDir);
  if (proposal.observed && config.mode !== "model") return { source: "unconfigured", status: "unknown", error: "尚未连接观察模型；已读取任务，尚未进行语义检查。" };
  if (config.mode !== "model") return hostAssistedAnalysis(proposal);
  const apiKey = await readApiKey(projectDir);
  const evidence = compactEvidence(proposal.evidence);
  const result = await meteredAnalysis(projectDir, { ...config, signal: proposal.signal }, apiKey, {
    ...(!proposal.observed ? { human_direction: cleanText(state.mission.raw, 2200), explicit_constraints: state.mission.constraints } : {}),
    retained_human_rules: state.memory.rules.slice(-6).map((rule) => rule.text),
    reminder_style: state.stance,
    // The independent observer judges impact from evidence, never from invented host defaults.
    ...(proposal.observed ? { observed_evidence: evidence } : {
      proposed_agent_direction: cleanText(proposal.direction || proposal.summary || "", 1400),
      why_now: cleanText(proposal.why || proposal.rationale || "", 800),
      impact: proposal.impact || "medium",
      reversibility: proposal.reversibility || "easy",
      alternatives: Array.isArray(proposal.alternatives) ? proposal.alternatives.slice(0, 5) : []
    })
  });
  if (proposal.observed && ["fork", "drift"].includes(result.status)) {
    const human = evidence.find((e) => e.role === "human" && result.humanQuote && e.text.includes(result.humanQuote));
    const assistant = evidence.find((e) => e.role === "assistant" && result.agentQuote && e.text.includes(result.agentQuote));
    if (!human || !assistant) return { source: "model", status: "unknown", error: "模型未提供能在任务中核对的原话，未发出提醒。" };
    if (result.confidence < 0.8 || result.impact !== "high") return { ...result, status: "unknown", error: "证据不足以发出方向提醒。" };
    result.humanSummary = result.humanQuote;
    result.agentSummary = result.agentQuote;
    result.evidence = [{ ...human, text: result.humanQuote }, { ...assistant, text: result.agentQuote }];
  }
  return result;
}

export async function testAnalyzer(projectDir, input) {
  const config = input ? sanitizeSettings({ ...loadAnalyzerSettings(projectDir), ...input }) : loadAnalyzerSettings(projectDir);
  if (input && config.endpoint !== loadAnalyzerSettings(projectDir).endpoint && !input.apiKey && !process.env.HOOP_ANALYZER_API_KEY) throw new Error("更换接口时，请填写该接口的密钥。");
  if (config.mode !== "model") return { ok: true, mode: "host-assisted" };
  const result = await meteredAnalysis(projectDir, config, input?.apiKey || await readApiKey(projectDir), {
    human_direction: "Keep the change small and reversible.",
    explicit_constraints: ["Do not create a second system."],
    proposed_agent_direction: "Reuse the existing component with a small reversible edit.",
    impact: "low",
    reversibility: "easy",
    alternatives: []
  });
  return { ok: true, mode: "model", result };
}
