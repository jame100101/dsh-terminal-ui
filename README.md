# DSH Terminal UI

A keyboard-driven terminal frontend for DeepSeek Harness. [中文](README.zh.md)

![Settings in an 80-column terminal running the official Harness tui profile](assets/tui-alpha-settings.png)

## Compatibility

| dsh-tui | Official dsh | Node.js | npm dist-tag |
| --- | --- | --- | --- |
| `0.4.0-alpha.2` | `0.2.3-alpha.4` | `^24.22.3` or `>=26.13.1` | `alpha` |
| `0.4.0-alpha.1` | `0.2.3-alpha.3` | `^24.22.3` or `>=26.13.1` | — |

## Quick start

Use a supported Node.js version and run these commands from your project directory.

```sh
npm install --global @deepseek-ai/dsh@0.2.3-alpha.4
dsh plugin --profile tui add @jame100101/dsh-tui@0.4.0-alpha.2
dsh --profile tui
```

## Architecture and features

Harness runs the agent, selects the model and owns tools, credentials and session storage. The plugin folds live events and persisted history into the same React/Ink transcript. Tool cards show patches and nested PTC calls. The jobs and workflow panels follow the active session.

Use `/settings` to manage provider credentials and MCP servers. The terminal masks secrets in displayed records. The optional `dsh-tui` launcher forwards arguments to the official CLI. [Plugin architecture](docs/architecture.md)

## Commands and keys

| Command or key | Action |
| --- | --- |
| `/help` | List available commands. |
| `/model` · `/settings` | Choose a model or open settings. |
| `/new` · `/resume` | Start a session or select a saved one. |
| `/jobs` · `/workflows` | Inspect background jobs or workflow runs. |
| `/source [callId]` | Inspect a masked tool record. |
| `Shift+Tab` | Cycle the file-permission mode from the composer. |
| `Ctrl+Z` · `fg` | Suspend on POSIX and return to the draft from the shell. |
| `/quit` | Exit the TUI. |

## Development and tests

Use pnpm 11.7.0 from the workspace root.

```sh
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm test
pnpm verify:repo && pnpm test:docs
pnpm test:load:host
pnpm test:load:renderer
```
