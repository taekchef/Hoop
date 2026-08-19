# Hoop v0.1 中文快速开始

Hoop 已经是一个可以运行的第一版，而不只是概念图。它只需要 **Node.js 20 或更新版本**，没有运行时 npm 依赖，也不需要 API Key。

## 先直接看它是什么

### macOS

解压后双击：

```text
Run Hoop.command
```

它会打开一个很小的 **Mini Hoop** 本地窗口。点击 **Try the sample fork**，可以完整看到：

```text
Listening → Aligned → Fork → Stay / Compare / Let it go
```

需要查看更完整的说明型界面时，双击：

```text
Explore Hoop.command
```

### 终端

```bash
cd /path/to/hoop-v0.1.0
npm run overlay
```

按 `Ctrl+C` 关闭。状态只保存在当前项目的 `.hoop/state.json`。

## 接入一个真实项目

假设 Hoop 被解压到：

```text
/Users/you/Downloads/hoop-v0.1.0
```

你的项目位于：

```text
/Users/you/Projects/my-app
```

接入 Codex CLI：

```bash
node /Users/you/Downloads/hoop-v0.1.0/bin/hoop.mjs install codex \
  --project /Users/you/Projects/my-app
```

接入 Claude Code：

```bash
node /Users/you/Downloads/hoop-v0.1.0/bin/hoop.mjs install claude \
  --project /Users/you/Projects/my-app
```

同时安装 Codex、Claude 和通用 MCP 定义：

```bash
node /Users/you/Downloads/hoop-v0.1.0/bin/hoop.mjs install all \
  --project /Users/you/Projects/my-app
```

然后让 Mini Hoop 绑定到同一个项目：

```bash
node /Users/you/Downloads/hoop-v0.1.0/bin/hoop.mjs overlay \
  --project /Users/you/Projects/my-app
```

之后仍然照常打开 Codex 或 Claude Code，不需要换成新的聊天应用。

在 Codex CLI 中，首次接入后打开一次 `/hooks`，检查并信任项目 Hook。

## 真实闭环如何工作

当 Agent 准备做一个重要、难回退或明显涉及产品方向的选择时，它调用：

```text
hoop_check_direction
```

如果 Hoop 发现方向分叉：

1. Mini Hoop 自动显示方向卡片；
2. Agent 调用 `hoop_await_decision` 等待；
3. 你点击 **Stay / Compare / Ignore**；
4. 具体 steering 文本回到同一个 MCP 会话；
5. Agent 按你的选择继续。

如果 Mini Hoop 没有打开，Agent 会退化为直接在原界面中询问，不会卡死。

## 检查与卸载

查看接入状态：

```bash
node /path/to/hoop/bin/hoop.mjs doctor --project /path/to/your-project
```

干净卸载：

```bash
node /path/to/hoop/bin/hoop.mjs uninstall all --project /path/to/your-project
```

安装器会先备份已有配置，并保留与 Hoop 无关的 Hook、MCP Server 和权限设置。

## 给其他模型继续开发

让它依次阅读：

1. `AGENTS.md`
2. `docs/SPEC.md`
3. `docs/ARCHITECTURE.md`
4. `docs/PROTOCOL.md`
5. `docs/VALIDATION.md`

然后要求它在交付前运行：

```bash
npm test
npm run check
npm run replay
```

## 当前边界

这一版已经能跑通完整视觉决策闭环，但它还不是万能的语义审查器。当前方向检测刻意采用少量、透明、可测试的中英文规则；中文任务与中文纠正可以直接形成 mission 和方向分叉。Agent 仍需要在真正重要的分叉处主动调用 Hoop。后续可以加入可选的快速语义分析器，但不应该让每个工具调用都变慢，也不应该把 Hoop 变成审批中心。
