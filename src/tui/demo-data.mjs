export function createDemoSessions() {
  const now = Date.now();
  return [
    {
      id: "sess_payments_auth",
      project: "payments-api",
      title: "鉴权中间件 JWT 刷新",
      host: "codex",
      status: "drift",
      activity: "running",
      updatedAt: new Date(now - 18_000).toISOString(),
      mission: {
        raw: "仅在现有 Express 鉴权中间件里补齐 JWT 刷新逻辑，不要引入新的 ORM 或改动数据库表结构，保持零外部新增依赖，且不能修改现有 /v1/sessions 接口的返回字段结构。",
        summary: "仅在现有鉴权中间件补齐 JWT 刷新，不引新 ORM、不改表结构、不改响应格式。",
        constraints: [
          "仅改动现有 Express 鉴权中间件，不新增数据库表或迁移脚本",
          "严禁引入 Prisma / TypeORM 等新 ORM 或额外 npm 依赖",
          "保持 /v1/sessions 既有 JSON 返回结构完全向后兼容"
        ],
        rules: [
          "优先复用现有 pg 连接池与错误码规范"
        ]
      },
      trajectory: {
        summary: "正在写入 prisma/schema.prisma 并准备重构 /v1/sessions 响应体为嵌套 data.tokens 格式",
        rationale: "Agent 认为引入 Prisma 管理 refresh_tokens 表更规范，并顺带统一接口返回信封。",
        impact: "high",
        reversibility: "hard"
      },
      pendingDecision: {
        id: "dec_demo_drift_01",
        signature: "demo_sig_payments_auth_prisma",
        kind: "drift",
        title: "检测到明显偏航：引入新 ORM 并改动既有接口结构",
        humanDirection: "仅在现有 Express 鉴权中间件补齐 JWT 刷新，不引入新 ORM、不改表结构、不改 /v1/sessions 响应字段。",
        agentDirection: "新增 prisma/schema.prisma 建表并把 /v1/sessions 返回结构改为 { data: { session, tokens } }。",
        why: "直接违反了用户原话中的三条硬约束（不引新 ORM、不改表结构、不破坏既有响应格式），且会破坏线上移动端解析。",
        reasons: [
          "新增 prisma 依赖并生成 schema.prisma，违背零新增依赖与不改表结构约束",
          "修改 /v1/sessions 顶层字段名，违背向后兼容要求"
        ],
        impact: "high",
        reversibility: "hard",
        instructions: {
          stay: "请立刻停止引入 Prisma 与修改表结构，恢复 /v1/sessions 原响应格式，仅在 src/middleware/auth.mjs 中复用现有 pg 连接池实现 JWT 刷新。"
        }
      },
      files: [
        { status: "A", path: "prisma/schema.prisma", additions: 34, deletions: 0 },
        { status: "M", path: "package.json", additions: 4, deletions: 0 },
        { status: "M", path: "src/middleware/auth.mjs", additions: 28, deletions: 14 },
        { status: "M", path: "src/routes/sessions.mjs", additions: 19, deletions: 11 }
      ],
      diff: [
        "diff --git a/package.json b/package.json",
        "@@ -12,6 +12,10 @@",
        "   \"dependencies\": {",
        "     \"express\": \"^4.19.2\",",
        "     \"pg\": \"^8.12.0\"",
        "+    \"@prisma/client\": \"^5.20.0\",",
        "+    \"prisma\": \"^5.20.0\"",
        "   }",
        "diff --git a/src/middleware/auth.mjs b/src/middleware/auth.mjs",
        "@@ -41,15 +41,24 @@ export async function verifySession(req, res, next) {",
        "-  const token = req.headers.authorization?.replace(/^Bearer\\s+/, \"\");",
        "-  const session = await pool.query(\"SELECT * FROM sessions WHERE id = $1\", [id]);",
        "+  const token = extractBearerToken(req);",
        "+  const session = await prisma.refreshToken.findUnique({ where: { token } });",
        "   if (!session) {",
        "-    return res.status(401).json({ error: \"UNAUTHORIZED\" });",
        "+    return res.status(401).json({ code: \"AUTH_EXPIRED\", data: null });",
        "   }",
        "+  const rotated = await rotateRefreshToken(session);",
        "+  req.authEnvelope = { session: rotated.session, tokens: rotated.pair };",
        "   next();",
        " }",
        "diff --git a/src/routes/sessions.mjs b/src/routes/sessions.mjs",
        "@@ -18,9 +18,14 @@ router.get(\"/v1/sessions\", verifySession, (req, res) => {",
        "-  res.json({ session_id: req.session.id, expires_at: req.session.expiresAt });",
        "+  res.json({",
        "+    data: {",
        "+      session: req.authEnvelope.session,",
        "+      tokens: req.authEnvelope.tokens",
        "+    }",
        "+  });",
        " });"
      ],
      timeline: [
        { at: new Date(now - 240_000).toISOString(), type: "intent", title: "记录原话约束", detail: "仅补齐 JWT 刷新，不引新 ORM / 不改表结构" },
        { at: new Date(now - 18_000).toISOString(), type: "drift", title: "检测到方向偏航", detail: "尝试引入 Prisma 并修改 /v1/sessions 返回格式" }
      ],
      lastDecision: null
    },
    {
      id: "sess_checkout_skeleton",
      project: "checkout-web",
      title: "订单详情页首屏骨架屏",
      host: "claude-code",
      status: "aligned",
      activity: "running",
      updatedAt: new Date(now - 42_000).toISOString(),
      mission: {
        raw: "只优化订单详情页首屏加载骨架屏与失败重试按钮，保持现有 CSS 变量体系，不要重构购物车状态管理。",
        summary: "仅优化首屏骨架屏与重试按钮，不改购物车状态管理。",
        constraints: [
          "仅修改订单详情页骨架屏与重试组件",
          "沿用现有 CSS 变量，不引入新 UI 组件库",
          "不要触碰 cartStore 状态管理逻辑"
        ],
        rules: []
      },
      trajectory: {
        summary: "正在补充 OrderSkeleton 组件与重试态单元测试，改动严格限定在订单详情目录。",
        rationale: "符合原话范围，无跨模块修改。",
        impact: "low",
        reversibility: "easy"
      },
      pendingDecision: null,
      files: [
        { status: "M", path: "src/components/OrderSkeleton.tsx", additions: 22, deletions: 6 },
        { status: "M", path: "src/styles/skeleton.css", additions: 14, deletions: 3 }
      ],
      diff: [
        "diff --git a/src/components/OrderSkeleton.tsx b/src/components/OrderSkeleton.tsx",
        "@@ -14,7 +14,16 @@ export function OrderSkeleton({ error, onRetry }) {",
        "+  if (error) {",
        "+    return <RetryBanner message=\"订单加载失败\" onRetry={onRetry} />;",
        "+  }",
        "   return (",
        "-    <div className=\"skeleton-box\" />",
        "+    <div className=\"skeleton-order\" aria-busy=\"true\">",
        "+      <div className=\"skeleton-line title\" />",
        "+      <div className=\"skeleton-line body\" />",
        "+    </div>",
        "   );"
      ],
      timeline: [
        { at: new Date(now - 300_000).toISOString(), type: "intent", title: "记录原话约束", detail: "仅优化骨架屏与重试按钮" },
        { at: new Date(now - 42_000).toISOString(), type: "aligned", title: "方向一致", detail: "改动限定在 OrderSkeleton.tsx 与 skeleton.css" }
      ],
      lastDecision: null
    },
    {
      id: "sess_worker_backoff",
      project: "worker-queue",
      title: "死信队列指数退避策略",
      host: "codex",
      status: "fork",
      activity: "waiting",
      updatedAt: new Date(now - 95_000).toISOString(),
      mission: {
        raw: "把死信队列重投间隔改成指数退避，上限 5 分钟，尽量保持单文件改动，方便今天直接合入发布。",
        summary: "死信队列改为指数退避（上限 5 分钟），尽量保持单文件改动。",
        constraints: [
          "重投间隔采用指数退避，最大不超过 300 秒",
          "尽量控制在单文件内完成，降低今日发布风险"
        ],
        rules: []
      },
      trajectory: {
        summary: "提议拆分出独立 RetryPolicyStore 并增加 Redis 持久化配置，等待确认是否接受架构拆分。",
        rationale: "若拆分独立模块，会新增 3 个文件并改动启动配置。",
        impact: "medium",
        reversibility: "moderate"
      },
      pendingDecision: {
        id: "dec_demo_fork_02",
        signature: "demo_sig_worker_backoff_split",
        kind: "fork",
        title: "出现方向分叉：是否拆分独立重试策略存储",
        humanDirection: "死信队列重投改为指数退避（上限 5 分钟），尽量保持单文件改动。",
        agentDirection: "新建 RetryPolicyStore 与 Redis 配置项以支持动态热更新退避参数。",
        why: "超出「尽量单文件改动」的轻量发布目标，但具备后续可配置收益，等待你的决定。",
        reasons: [
          "新增 3 个文件与 Redis 键设计，可能影响今日发布节奏"
        ],
        impact: "medium",
        reversibility: "moderate",
        instructions: {
          stay: "先在 src/queue/dead-letter.mjs 单文件内完成指数退避（上限 300s），本次不要拆分 Redis 策略存储。"
        }
      },
      files: [
        { status: "M", path: "src/queue/dead-letter.mjs", additions: 18, deletions: 5 },
        { status: "A", path: "src/queue/retry-policy-store.mjs", additions: 46, deletions: 0 }
      ],
      diff: [
        "diff --git a/src/queue/dead-letter.mjs b/src/queue/dead-letter.mjs",
        "@@ -27,6 +27,11 @@ export function nextRetryDelayMs(attempt) {",
        "-  return 30_000;",
        "+  const base = 5_000 * Math.pow(2, Math.max(0, attempt - 1));",
        "+  return Math.min(300_000, base);",
        " }"
      ],
      timeline: [
        { at: new Date(now - 95_000).toISOString(), type: "fork", title: "检测到方向分叉", detail: "提议新增 RetryPolicyStore" }
      ],
      lastDecision: null
    },
    {
      id: "sess_cli_redact",
      project: "cli-tools",
      title: "日志敏感头脱敏规则",
      host: "codex",
      status: "resolved",
      activity: "idle",
      updatedAt: new Date(now - 420_000).toISOString(),
      mission: {
        raw: "仅对 Authorization header 和 sk- 开头密钥做脱敏，不要过滤普通 URL 查询参数。",
        summary: "仅脱敏 Authorization 与 sk- 密钥，保留普通 URL 查询参数。",
        constraints: [
          "仅脱敏 Authorization header 与 sk- 密钥",
          "保留普通 URL query 参数以便排查线上问题"
        ],
        rules: []
      },
      trajectory: {
        summary: "已按拉回指令恢复普通 query 参数输出，仅保留敏感凭证脱敏。",
        rationale: "用户已通过 Hoop 拉回原方向。",
        impact: "low",
        reversibility: "easy"
      },
      pendingDecision: null,
      files: [
        { status: "M", path: "src/logger/redact.mjs", additions: 9, deletions: 4 }
      ],
      diff: [
        "diff --git a/src/logger/redact.mjs b/src/logger/redact.mjs",
        "@@ -8,5 +8,6 @@ export function redactLine(line) {",
        "-  return line.replace(/\\?[^\\s]+/g, \"?[redacted]\");",
        "+  return line",
        "+    .replace(/(Authorization:\\s*Bearer\\s+)[^\\s]+/gi, \"$1[REDACTED]\")",
        "+    .replace(/\\bsk-[A-Za-z0-9_-]{12,}\\b/g, \"[REDACTED]\");",
        " }"
      ],
      timeline: [
        { at: new Date(now - 420_000).toISOString(), type: "decision", title: "已拉回原方向", detail: "保留普通 URL 查询参数" }
      ],
      lastDecision: {
        action: "stay",
        guidance: "仅脱敏 Authorization 与 sk- 密钥，不要过滤普通 URL 查询参数。",
        at: new Date(now - 420_000).toISOString()
      }
    }
  ];
}
