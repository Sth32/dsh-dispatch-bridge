# 本机派单 API · v1

只在需要从另一个程序派单时启用。打开 **设置 → 派单桥 → 允许本机客户端连接**，端口 `0` 表示由操作系统分配。点「测试连接」会核对地址文件、令牌文件与实际鉴权。请先用专门创建的空白测试会话验证，别把测试消息送进业务会话。

## 用安装包自带的命令行

在运行 DSH 的同一台机器、同一系统账户下执行。以下示例是 PowerShell 7，Node.js ≥ 24.9；桌面版默认 profile 为 `desktop`。使用 Web 时把第一行改成 `'web'`。如果 DSH 使用自定义根目录，改 `$root` 并设置 `$env:DSH_HOME` 指向同一目录。

```powershell
$env:DSH_PROFILE = 'desktop'
$root = Join-Path $HOME '.dsh'
$cli = Join-Path $root "profiles/$env:DSH_PROFILE/node_modules/dsh-dispatch-bridge/bin/dispatch.js"
node $cli capabilities
node $cli list
```

从列表或会话标题栏复制完整 ID，先核对目录和模型。然后发送一条消息、等待、按原消息 ID 读回。`-` 表示从标准输入读取 JSON，不用把正文或令牌写进参数。

```powershell
$sid = Read-Host '专用测试会话的完整 ID'
$order = @{
  sessionId = $sid
  text = '仅回复：已收到测试消息。不要调用工具。'
  requestId = [guid]::NewGuid().ToString()
  mode = 'queue'
} | ConvertTo-Json -Compress
$r = $order | node $cli send - | ConvertFrom-Json
if (-not $r.ok) { throw '请先核对投递记录，不要换 ID 重发' }
$ticket = @{sessionId=$sid; messageId=$r.messageId} | ConvertTo-Json -Compress
$ticket | node $cli wait -
$ticket | node $cli progress -
```

CLI 可以设置 `DSH_DISPATCH_ENDPOINT` 直接指向设置页给出的 `endpoint.json` **文件路径**，不是 URL。每次启动重新打开文件，不要缓存某次分配的端口或令牌。

## 自行接入

1. 在当前 profile 的 `dispatch-bridge/endpoint.json` 读取 `baseURL`、`instance`、`protocolVersion`。只接受本机 `http://127.0.0.1:<port>`、版本 1。
2. 从同目录的 `token` 文件读取本次启动的令牌，去掉末尾换行；确认发现文件没有变化。仅发送到该回环地址，不跟随重定向，不用浏览器、不走代理。
3. 所有请求均带 `X-Task-Bridge-Token`。POST 另带 `Content-Type: application/json`。先查 `GET /v1/capabilities`。令牌错误时为桥返回的 JSON 401。不得把令牌放在 URL、模型消息或日志里。

| 方法及路径 | 参数或结果 |
|---|---|
| GET `/v1/capabilities` | 当前协议、插件版本、能力、端点和限制。 |
| GET `/v1/list` | 可选 `filter`（状态、标题、目录或 ID）、`team`、`workspaceId`、`ungrouped`、`includeSubagents`、`limit`（1–500，默认 50）。结果为 `sessions` 和 `total`。不列出已归档会话。 |
| GET `/v1/models` | `models` 含 provider、model、efforts；另有宿主和插件默认值。上游解析失败的模型会标记为不可用。 |
| POST `/v1/send` | 必填 `sessionId`、`text`。`mode` 默认为 `queue`；`steer` 要求最新 `expectedTurn`，不自动改投。可选 `requestId`、`reference`。 |
| POST `/v1/spawn` | 必填 `prompt`。可选 `title`、`team`、`externalRef`、`requestId`、新的 `sessionId`（UUID）、`workspaceId` 或 `cwd`、`provider` 和 `model`、`reasoningEffort`。请提供已注册的完整工作区路径；未指定时用插件默认目录，否则用户主目录。不会自动迁移已有会话。 |
| GET `/v1/progress` | 必填 `sessionId`。指定 `messageId` 只追踪对应消息，推荐这样读回；可选数字 `cursor`，下页沿用服务端返回的 `cursor`。每页最多 64 条可见事件。`firstReply` 和 `lastReply` 是对应范围内的可见回复摘录，游标只作用于 `events`。 |
| GET `/v1/wait` | `sessionId` 或逗号分隔的 `sessionIds`，最多 32 个。`mode=any` 或 `all`（默认）。`timeoutMs` 默认 30000，最多 50000。单会话可带 `messageId`，否则仅判断会话空闲且输入队列为空。 |

`send` 和 `spawn` 成功返回 `sessionId`、`messageId`、`requestId`、`delivered`（`next-turn` 或 `next-step`）等。`spawn` 和 `send` 可能触发模型调用。外部 API 不提供停止、移动、手工确认或自动回传；需要结果时主动读回。单次请求体最多 128 KiB，正文最多 65536 个字符。所有入口合计每 60 秒最多新建 10 个会话。

## 结果与重试

- 请求 ID 由调用方为每笔业务生成并保存。**同一入口、同一调用方下，同一 ID 只能对应同一份请求**。重放已接收请求会返回原回执和 `replayed: true`；同一 ID 改内容会得到 `request_conflict`。去重只覆盖仍保留的本机回执，不能承诺跨任意故障、无限期的恰好一次投递。
- `queued` 是已入队；`running` 代表正在处理；`responded` 只说明存在回复；`completed`、`failed`、`canceled` 是轮次终态。`wait.done=true` 也可能是失败或取消。运行中收到的多条补充可共享同一轮回复，按正文验收。
- `pending`、`uncertain`、网络中断或 `delivery_unknown` 时先查回执和目标会话。`session_created` 表示可能已创建空会话，核对它再决定是否补发。不要自动改用新的请求 ID。`timedOut=true` 只是等待超时。
- `target_turn_required`、`stale_turn` 或 `not_running`：重新核对目标和意图，不能盲目切换到下一轮。`queue_full` 或 `spawn_throttled`：等待队列有余量再试。控制台停止当前轮次不会清空下一轮消息，可能需要新消息唤醒。
- 本协议的路径参考了 Task Coordinator，但令牌、发现文件、重试与消息回执由本插件独立管理。已有客户端要按上表核对，不承诺旧版 MCP 原样可用。
