<div align="center">
  <img src="icon.svg" width="64" alt="">
  <h1>派单桥 · DSH Dispatch Bridge</h1>
  <p>让已经打开的 DSH 会话接着干活。派到哪、有没有读、回了什么，按同一条消息核对。</p>
  <a href="https://github.com/Sth32/dsh-dispatch-bridge/releases"><img src="https://img.shields.io/badge/bundle-0.1.1-0e5858" alt="bundle 0.1.1"></a>
  <img src="https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.2-315dd5" alt="DSH >=0.3.0-rc.2">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-555" alt="MIT"></a>
</div>

## 安装

在 DSH 的插件安装框粘贴仓库地址，安装默认分支版本；也可选择本地打好的 `.tgz`。不要选 GitHub 自动生成的 Source code 压缩包。

```text
https://github.com/Sth32/dsh-dispatch-bridge
```

安装后按宿主提示启用或重启。先用一个测试会话试派单。只在 DSH 内操作，**不用打开外部桥**，也不用再填模型密钥。任务按目标会话实际选择的供应商计费。

## 接着已有会话做

打开任一会话的 **派单** 标签，搜标题或会话 ID，核对目录和模型，再发送指令。默认「下一轮」不打断当前工作；「当前轮」只给还在跑的那一轮追加纠正，目标已换轮就拒绝。点回执可读本轮回复，点「打开会话」回到原对话。

会话内用 `dispatch_progress` 查看非直属会话正文时，按**发起会话**的 DSH 权限开关处理。标准「完全权限」不再弹派单桥问答卡，常规模式使用宿主审批；派单、停轮和分组调整仍需确认。

![在已有会话里核对消息回执和对应回复](docs/images/board.png)

## 一起做，分开看

- **新建任务**：可选工作区、团队、模型和思考等级。没有插件默认目录时，面板优先预选发起会话所属的已注册工作区；提交前可改。指定模型只用于新会话，不写宿主全局默认。
- **批量确认**：直接对 DSH 说「把接口检查和用例审查拆成两项，让我勾选后再派单」。支持原生问答的顶层会话可调用 `dispatch_confirm_select`；只执行你在确认卡中选中的任务。
- **协作图**：只按已投递的回执展示来源与目标，不靠标题猜关系。点连线对应的任务就能核对原单。
- **外部程序**：在「设置 → 派单桥」启用本机连接，端口保留 `0`，点「测试连接」。同机命令行能发现重启后的新地址，不需要把令牌交给模型。

![从协作图回看手动和外部派单](docs/images/graph.png)

两张图来自独立 DSH Web 测试环境；会话、模型回复和工作目录均为合成示例。

[使用与排错](docs/UX.md) · [本机 API 与 CLI](docs/API.md) · [与 Task Coordinator 的差异](docs/PARITY.md) · [安全边界](SECURITY.md) · [更新记录](CHANGELOG.md)

## 开发

Node.js ≥ 24.9。执行 `npm test` 运行本地测试，`npm pack` 生成 DSH 组合包。在独立 Web profile 使用 `dsh plugin --profile web add /absolute/path/to/dsh-dispatch-bridge-0.1.1.tgz`，不要从 CLI 操作由 Desktop 独占管理的 profile。见 [原生宿主与 Chromium 测试](tests/e2e/README.md)。

独立 MIT 实现，参考 [Task Coordinator](https://github.com/Kayungko/dsh-plugin-task-coordinator) 的公开需求和接口。两者不共用令牌、历史和工具名。详见 [NOTICE](NOTICE)。
