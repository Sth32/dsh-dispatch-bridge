# DSH Web 集成验收

这些测试把 **npm 打出的本地安装包** 交给 DSH 自带的插件管理器，再启动真实的 Web 宿主和 Chromium。测试使用临时 HOME、独立 Web profile、两个临时工作区和仅监听回环地址的合成模型。不会连接已有 DSH 实例，也不需要账户或模型 API Key。

在仓库根目录运行。以下命令适用于 Linux、Node 24.24；初次安装测试依赖、Chromium 和插件依赖需要联网。

```sh
lab="$(mktemp -d)"
npm install --prefix "$lab" --no-audit --no-fund --ignore-scripts \
  @deepseek-ai/dsh@0.3.0-rc.3 playwright@1.62.1 pnpm@11.25.0
"$lab/node_modules/.bin/playwright" install chromium
export DSH_TEST_CLI="$lab/node_modules/@deepseek-ai/dsh/lib/bin.js"
bundle="$(npm pack --silent --ignore-scripts --pack-destination "$lab")"
node tests/e2e/run.mjs "$lab/$bundle"
node tests/tool-host.mjs "$lab/$bundle"
node tests/read-policy-host.mjs "$lab/$bundle"
```

- `run.mjs`：通过原生设置启用监听，检查回环地址、令牌鉴权、会话投递、回执和回复关联、重复请求、队列、跨工作区新建、重启后发现、CLI 及关闭与重开。
- `tool-host.mjs`：让本地合成模型通过宿主调用派单工具，在真实问答卡中仅批准一项，并读回那一项的结果。
- `read-policy-host.mjs`：先创建会话，重启宿主，再从另一顶层会话读取既有目标。点原生的拒绝与允许一次，切到完全权限后不弹卡，再切回常规模式验证恢复审批。
- 切换宿主版本时另建测试目录，使用同一个安装包回归。0.3.0-rc.2 和 rc.3 均为测试目标。
- `DSH_TEST_CHROMIUM` 可指定已有 Chromium 可执行文件。设 `DSH_TEST_THEME=dark` 验收深色模式；设 `DSH_TEST_SCREENSHOTS` 为输出目录留存界面图，亮暗模式请分别指定目录。
- 离线环境可用 `DSH_TEST_OFFLINE=1`，并用 `DSH_TEST_PNPM_HOME`、`DSH_TEST_PNPM_CACHE` 指向专为测试预热的 pnpm 目录和 XDG 缓存，不能使用生产 profile 替代。

此处验证真实 DSH Web 宿主与插件交互、实际 HTTP 传输和宿主会话事件，不代表真实大模型回答质量、Electron 窗口集成或第三方调用端兼容性。
