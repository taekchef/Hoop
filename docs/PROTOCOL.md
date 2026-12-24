# Hoop 状态与接口

共享操作：`getState`、`setIntent`、`checkDirection`、`decide`、`finish`，均按项目与任务标识路由。

## 状态

```text
dormant → listening
listening → aligned / fork / drift / unknown
fork / drift → resolved（保持、比较或忽略）
resolved → listening（同任务收到新要求或回复）
```

捕获要求不是方向一致。未检查和检查失败时 `alignment.score` 为 null；界面不显示百分比。回合结束与任务结束分开，Stop 不会清空同一任务的原始要求。

外部观察元数据位于 `observation`，包含来源、读取位置、有限证据、最后事件时间、检查标识和错误。内部推理与工具输出不保存。

`observation.checkingUntil` 是正在执行的检查截止时间，只有共享检查操作能设置；结束、取消或用户发来新要求时清零。前端不会把单独的 `listening` 状态当作模型正在执行，也不会让过期检查持续运动。圆环和文字统一由 `public/status.js` 决定；已保存但未送达的决定显示等待，读取确认显示完成，均不等于方向已经落实。

## 决定

`pendingDecision` 含不可变的决定标识、方向证据和完整候选纠正文字。界面提交 `session_id` 与 `decision_id`，服务拒绝已过期的决定。

`lastDecision` 含实际确认的 action、guidance 和 delivery。只有工具实际读取，delivery 才从 pending 变为 received。忽略时 guidance 为空；保留规则须显式传入 `retain_rule: true`。

## MCP

标准输入输出使用逐行 JSON-RPC：
`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。

工具：
`hoop_get_state`、`hoop_capture_intent`、`hoop_check_direction`、`hoop_await_decision`、`hoop_record_decision`、`hoop_finish`。

等待工具通过决定标识找到原任务，返回用户确认的完整文字。协议输出只写 stdout，诊断写 stderr。

## HTTP

```text
GET  /api/state          当前选中任务
GET  /api/system         项目、选中状态、用量与观察能力（传入 ?integrations=1 时附带配置安装状态）
GET  /api/integrations   合作式工具配置安装状态
GET  /api/sessions       所选项目中的任务
GET  /events             状态与系统事件流（默认消息为状态，具名 system 事件为系统快照）
POST /api/project       更换项目（绝对文件夹路径）
POST /api/session       选择任务
POST /api/observer      开始或暂停独立观察
GET  /api/analyzer      模型配置，不返回密钥
POST /api/analyzer      保存模型配置
POST /api/analyzer/test 测试填写的配置，不保存
POST /api/integrations 安装或移除合作式工具配置
POST /api/intent
POST /api/check
POST /api/decision
POST /api/stance
POST /api/mute
POST /api/reset
```

服务接受本机 Host，拒绝跨站来源的请求。项目切换停止旧观察器，任务操作保持各自提交范围。
