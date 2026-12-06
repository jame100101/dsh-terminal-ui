# @jame100101/dsh-tui

Terminal UI bundle and optional launcher for official DeepSeek Harness. [中文](README.zh.md)

Version `0.4.0-alpha.2` targets `@deepseek-ai/dsh@0.2.3-alpha.4` and Node.js `^24.22.3 || >=26.13.1`. Install the bundle in the profile that will run it.

```sh
npm install --global @deepseek-ai/dsh@0.2.3-alpha.4
dsh plugin --profile tui add @jame100101/dsh-tui@0.4.0-alpha.2
dsh --profile tui
```

The bundle includes the React/Ink frontend, its patched Ink runtime and four preset declarations. Harness owns credentials and sessions under `DSH_HOME`. Use the same home to keep them when upgrading.

## Launcher

When the package bin is on `PATH`, `dsh-tui` starts `dsh --profile tui`. It resolves the official executable from `DSH_BIN` or `PATH` and checks its version before starting.

| Invocation | Action |
| --- | --- |
| `dsh-tui -c` | Continue the latest session used in the current directory. |
| `dsh-tui -r [session]` | Open the picker or resume by ID, prefix or title. |
| `dsh-tui -c --fork-session` | Fork the resumed session at its last completed turn. |
| `dsh-tui -p "task"` | Run one task, print the answer and exit. |

When an interactive child exits, the launcher restores the parent terminal. [Repository and development instructions](https://github.com/jame100101/dsh-terminal-ui)
