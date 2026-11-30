# @jame100101/dsh-tui

官方 DeepSeek Harness 的终端界面插件包与可选启动器。[English](README.md)

`0.4.0-alpha.1` 适配 `@deepseek-ai/dsh@0.2.3-alpha.3`，要求 Node.js `^24.22.3 || >=26.13.1`。alpha 发布后，将插件安装到实际运行它的 profile。

```sh
npm install --global @deepseek-ai/dsh@0.2.3-alpha.3
dsh plugin --profile tui add @jame100101/dsh-tui@0.4.0-alpha.1
dsh --profile tui
```

包内包含 React/Ink 前端、打过补丁的 Ink 和四套预设声明。Harness 在 `DSH_HOME` 下管理凭据与会话，升级时沿用同一目录即可保留。

## 启动器

包内的可执行文件位于 `PATH` 时，可以用 `dsh-tui` 启动 `dsh --profile tui`。启动器从 `DSH_BIN` 或 `PATH` 解析官方可执行文件，核对版本后启动。

| 调用 | 用途 |
| --- | --- |
| `dsh-tui -c` | 继续当前目录最近使用的会话。 |
| `dsh-tui -r [session]` | 打开选择器，或按 ID、前缀、标题恢复会话。 |
| `dsh-tui -c --fork-session` | 从恢复会话的最后一个已完成轮次创建分支。 |
| `dsh-tui -p "task"` | 执行一个任务，打印回答并退出。 |

交互子进程退出时，启动器恢复父终端状态。[仓库与开发说明](https://github.com/jame100101/dsh-terminal-ui)
