# DSH Terminal UI

DeepSeek Harness 的键盘驱动终端前端。[English](README.md)

![官方 Harness 的 tui profile 中的设置面板，截自 80 列真实终端回放](assets/tui-alpha-settings.png)

## 版本兼容

| dsh-tui | 官方 dsh | Node.js | npm dist-tag |
| --- | --- | --- | --- |
| `0.4.0-alpha.2` | `0.2.3-alpha.4` | `^24.22.3` 或 `>=26.13.1` | `alpha` |
| `0.4.0-alpha.1` | `0.2.3-alpha.3` | `^24.22.3` 或 `>=26.13.1` | — |

## 快速开始

使用表中支持的 Node.js 版本，在项目目录执行以下命令。

```sh
npm install --global @deepseek-ai/dsh@0.2.3-alpha.4
dsh plugin --profile tui add @jame100101/dsh-tui@0.4.0-alpha.2
dsh --profile tui
```

## 架构与特性

Harness 执行 Agent、选择模型，管理工具、凭据与会话存储。插件把实时事件和持久化历史转换成同一套 React/Ink 对话记录。工具卡片展示补丁和嵌套 PTC 调用，任务与工作流面板随当前会话切换。

通过 `/settings` 管理服务商凭据与 MCP 服务器。终端会对展示的记录脱敏。可选的 `dsh-tui` 启动器把参数转交给官方 CLI。[插件架构](docs/architecture.zh.md)

## 常用命令与快捷键

| 命令或按键 | 用途 |
| --- | --- |
| `/help` | 查看可用命令。 |
| `/model` · `/settings` | 选择模型或打开设置。 |
| `/new` · `/resume` | 新建会话或选择已保存的会话。 |
| `/jobs` · `/workflows` | 查看后台任务或工作流。 |
| `/source [callId]` | 查看脱敏的工具调用记录。 |
| `Shift+Tab` | 在输入区轮换文件权限模式。 |
| `Ctrl+Z` · `fg` | 在 POSIX 系统挂起，从 shell 回到原草稿。 |
| `/quit` | 退出终端界面。 |

## 开发与测试

在仓库根目录使用 pnpm 11.7.0。

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm test
pnpm verify:repo && pnpm test:docs
pnpm test:load:host
pnpm test:load:renderer
```
