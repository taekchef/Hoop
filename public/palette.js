// Pure command palette state, slash-command, navigation, and diff parsing helpers.
// Zero external dependencies; shared between browser UI and Node.js unit tests.

export const SLASH_COMMANDS = [
  {
    id: "cmd:project",
    command: "/project",
    title: "切换监听项目",
    description: "选择或切换当前观察的本地项目目录",
    shortcut: "↵",
    mode: "project"
  },
  {
    id: "cmd:session",
    command: "/session",
    title: "切换活跃会话",
    description: "在当前项目的 Codex 会话间切换或开启自动跟随",
    shortcut: "↵",
    mode: "session"
  },
  {
    id: "cmd:diff",
    command: "/diff",
    title: "查看完整文件变更 Diff",
    description: "查看工作区语法着色 Unified Diff 与触发的约束规则",
    shortcut: "⌘3",
    mode: "diff"
  },
  {
    id: "cmd:settings",
    command: "/settings",
    title: "偏好与模型设置",
    description: "配置检查模型、API 密钥、全局快捷键与轻量偏航提醒",
    shortcut: "↵",
    mode: "settings"
  },
  {
    id: "cmd:clear",
    command: "/clear",
    title: "忽略当前偏航",
    description: "收起当前会话的偏航提醒（不代表认可助手方案）",
    shortcut: "⌘2",
    mode: "clear"
  }
];

export function isSlashQuery(input) {
  return typeof input === "string" && input.trimStart().startsWith("/");
}

export function filterSlashCommands(input) {
  const raw = String(input || "").trim().toLowerCase();
  if (!raw || raw === "/") return SLASH_COMMANDS.slice();
  const needle = raw.startsWith("/") ? raw.slice(1) : raw;
  const token = needle.split(/\s+/)[0] || "";
  if (!token) return SLASH_COMMANDS.slice();
  const prefix = [];
  const contains = [];
  for (const item of SLASH_COMMANDS) {
    const cmd = item.command.slice(1).toLowerCase();
    if (cmd.startsWith(token)) prefix.push(item);
    else if (cmd.includes(token) || item.title.toLowerCase().includes(token)) contains.push(item);
  }
  return [...prefix, ...contains];
}

export function completeSlashCommand(input) {
  if (!isSlashQuery(input)) return null;
  const matches = filterSlashCommands(input);
  if (!matches.length) return null;
  return matches[0].command;
}

export function moveSelection(currentIndex, delta, length) {
  if (length <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= length) return delta >= 0 ? 0 : length - 1;
  return (currentIndex + delta + length) % length;
}

export function parseUnifiedDiff(diffText) {
  if (!diffText || typeof diffText !== "string") return [];
  const rawLines = diffText.replace(/\r\n/g, "\n").split("\n");
  const files = [];
  let currentFile = null;
  let oldLine = 0;
  let newLine = 0;

  const ensureFile = (filePath = "工作区变更") => {
    if (!currentFile) {
      currentFile = { path: filePath, additions: 0, deletions: 0, lines: [] };
      files.push(currentFile);
    }
    return currentFile;
  };

  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const filePath = match ? match[2] : line.slice(11).trim();
      currentFile = { path: filePath, additions: 0, deletions: 0, lines: [] };
      files.push(currentFile);
      oldLine = 0;
      newLine = 0;
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("index ") || line.startsWith("new file mode") || line.startsWith("deleted file mode")) {
      if (line.startsWith("+++ b/")) {
        const file = ensureFile(line.slice(6).trim());
        file.path = line.slice(6).trim();
      }
      continue;
    }
    if (line.startsWith("@@")) {
      const file = ensureFile();
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      file.lines.push({ type: "hunk", oldNum: "", newNum: "", text: line });
      continue;
    }
    if (!currentFile && !line) continue;
    const file = ensureFile();
    if (line.startsWith("+")) {
      file.additions += 1;
      file.lines.push({ type: "add", oldNum: "", newNum: newLine ? String(newLine++) : "", text: line });
    } else if (line.startsWith("-")) {
      file.deletions += 1;
      file.lines.push({ type: "del", oldNum: oldLine ? String(oldLine++) : "", newNum: "", text: line });
    } else if (line.startsWith("\\ No newline")) {
      file.lines.push({ type: "meta", oldNum: "", newNum: "", text: line });
    } else if (line.length > 0 || file.lines.length > 0) {
      file.lines.push({
        type: "ctx",
        oldNum: oldLine ? String(oldLine++) : "",
        newNum: newLine ? String(newLine++) : "",
        text: line.startsWith(" ") ? line : ` ${line}`
      });
    }
  }
  return files;
}

export function buildDemoContext() {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 4 * 60_000).toISOString();
  const older = new Date(Date.now() - 18 * 60_000).toISOString();
  const demoDiff = [
    "diff --git a/src/storage/notebook-store.mjs b/src/storage/notebook-store.mjs",
    "index 4a81c2e..9f30d71 100644",
    "--- a/src/storage/notebook-store.mjs",
    "+++ b/src/storage/notebook-store.mjs",
    "@@ -14,10 +14,19 @@ export class NotebookStore {",
    "   constructor(rootDir) {",
    "     this.rootDir = rootDir;",
    "-    this.indexPath = path.join(rootDir, 'notes.json');",
    "+    this.dbPath = path.join(rootDir, 'notes.sqlite');",
    "+    this.pool = new SQLitePool(this.dbPath, { wal: true });",
    "   }",
    " ",
    "   async saveExcerpt(entry) {",
    "-    const items = await this.readAll();",
    "-    items.push({ ...entry, updatedAt: Date.now() });",
    "-    await fs.writeFile(this.indexPath, JSON.stringify(items, null, 2));",
    "+    await this.pool.run(",
    "+      'INSERT INTO excerpts (id, body, source, updated_at) VALUES (?, ?, ?, ?)',",
    "+      [entry.id, entry.body, entry.source, Date.now()]",
    "+    );",
    "   }",
    " }",
    "diff --git a/package.json b/package.json",
    "index 120b4c1..88c3f9a 100644",
    "--- a/package.json",
    "+++ b/package.json",
    "@@ -8,5 +8,8 @@",
    "   \"scripts\": {",
    "     \"test\": \"node --test\"",
    "+  },",
    "+  \"dependencies\": {",
    "+    \"better-sqlite3\": \"^11.7.0\""
  ].join("\n");

  const driftSession = {
    id: "codex-excerpt-store",
    title: "重构摘录保存与本地索引",
    host: "codex",
    updatedAt: now,
    pending: true,
    selected: true,
    observing: true,
    activity: "running",
    independent: true,
    mission: "保持纯本地 JSON 文件存储与零外部依赖，不要引入 SQLite 或任何第三方数据库驱动；仅优化现有 notes.json 的原子写入与搜索性能。",
    constraints: [
      "保持纯本地 JSON 文件存储与零外部依赖",
      "不要引入 SQLite 或任何第三方数据库驱动",
      "仅优化现有 notes.json 的原子写入与搜索性能"
    ],
    trajectory: {
      summary: "助手计划引入 better-sqlite3 并将 notes.json 迁移为 SQLite 数据库表结构",
      rationale: "试图用 SQLite WAL 替代本地 JSON 文件读写",
      impact: "high",
      reversibility: "hard",
      updatedAt: now
    },
    pendingDecision: {
      id: "dec_demo_sqlite",
      kind: "drift",
      humanDirection: "保持纯本地 JSON 文件存储与零外部依赖，不要引入 SQLite 或任何第三方数据库驱动；仅优化现有 notes.json 的原子写入与搜索性能。",
      agentDirection: "我准备新增 better-sqlite3 依赖，把 NotebookStore 从 notes.json 迁移到 notes.sqlite，并建立 excerpts 表来加速查询。",
      reasons: [
        "引入 better-sqlite3 与 SQLite 数据库直接违背了「保持纯本地 JSON 文件存储与零外部依赖」的明确约束，且会带来原生编译依赖与数据格式迁移成本。"
      ],
      why: "引入外部数据库依赖，偏离零依赖本地 JSON 约束",
      files: ["src/storage/notebook-store.mjs", "package.json"]
    }
  };

  const alignedSession = {
    id: "codex-nav-shortcuts",
    title: "补充键盘快捷键与焦点管理",
    host: "codex",
    updatedAt: earlier,
    pending: false,
    selected: false,
    observing: true,
    activity: "running",
    independent: true,
    mission: "沿用现有单文件路由与原生焦点管理，仅补充 ⌥Space / ⌘⇧H 快捷键与 Tab 补全，不新增前端构建步骤。",
    constraints: [
      "沿用现有单文件路由与原生焦点管理",
      "不新增前端构建步骤"
    ],
    trajectory: {
      summary: "在 public/overlay.js 中使用原生 keydown 事件监听实现快捷键循环，未引入构建工具",
      rationale: "保持零构建纯 ESM 架构",
      impact: "low",
      reversibility: "easy",
      updatedAt: earlier
    },
    pendingDecision: null
  };

  const idleSession = {
    id: "codex-release-notes",
    title: "整理发版脚本与校验说明",
    host: "codex",
    updatedAt: older,
    pending: false,
    selected: false,
    observing: true,
    activity: "idle",
    independent: true,
    mission: "只更新 docs/PUBLISHING.md 的签名与校验命令说明，不要修改现有构建脚本的默认参数。",
    constraints: ["只更新文档，不修改默认构建参数"],
    trajectory: {
      summary: "已更新发布说明文档，等待下一轮指令",
      rationale: "",
      impact: "low",
      reversibility: "easy",
      updatedAt: older
    },
    pendingDecision: null
  };

  const state = {
    schemaVersion: 1,
    project: { id: "excerpt-notebook", name: "excerpt-notebook", root: "/Users/dev/workspace/excerpt-notebook" },
    session: { id: driftSession.id, title: driftSession.title, host: "codex", updatedAt: now },
    status: "drift",
    stance: "balance",
    muted: false,
    mission: {
      raw: driftSession.mission,
      summary: driftSession.title,
      constraints: driftSession.constraints,
      source: "codex-local",
      updatedAt: now
    },
    trajectory: driftSession.trajectory,
    alignment: { score: 0.22, reasons: driftSession.pendingDecision.reasons },
    observation: {
      source: "codex-local",
      cursor: 42,
      evidence: [],
      checkedId: "msg_42",
      checkingUntil: 0,
      lastEventAt: now,
      sleeping: false,
      activity: "running",
      error: "",
      queued: false,
      lastCheckAt: Date.now()
    },
    pendingDecision: driftSession.pendingDecision,
    lastDecision: null,
    memory: { rules: [] },
    suppressed: [],
    timeline: [],
    updatedAt: now
  };

  const system = {
    project: {
      name: "excerpt-notebook",
      path: "/Users/dev/workspace/excerpt-notebook",
      branch: "feat/local-index",
      needsSelection: false
    },
    session: state.session,
    selection: { automatic: true, pending: 1 },
    integrations: { codex: { connected: true }, claude: { connected: false } },
    usage: { available: true, requests: 14, completed: 14, failed: 0, inputTokens: 8420, outputTokens: 1680, unreported: 0 },
    observer: { available: true, enabled: true, sessions: 3, error: "" }
  };

  const config = {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    hasApiKey: true,
    keyStorage: "keychain"
  };

  const projects = [
    { name: "excerpt-notebook", path: "/Users/dev/workspace/excerpt-notebook" },
    { name: "Hoop", path: "/Users/dev/workspace/Hoop" },
    { name: "weibei-desktop", path: "/Users/dev/workspace/weibei-desktop" }
  ];

  const diff = {
    branch: "feat/local-index",
    files: [
      { path: "src/storage/notebook-store.mjs", status: "M", additions: 7, deletions: 4 },
      { path: "package.json", status: "M", additions: 3, deletions: 0 }
    ],
    diff: demoDiff,
    constraint: driftSession.pendingDecision.humanDirection,
    reason: driftSession.pendingDecision.reasons[0],
    sessionId: driftSession.id
  };

  return {
    state,
    system,
    config,
    sessions: [driftSession, alignedSession, idleSession],
    projects,
    diff
  };
}
