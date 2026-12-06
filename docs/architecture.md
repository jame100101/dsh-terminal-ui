# Plugin architecture

English · [中文](architecture.zh.md)

## Ownership

The official Harness process owns the agent loop, model routing, tool execution, credentials and persistence. The `tui` profile loads the plugin through Cordis. The host adapter builds a store for each session. The React/Ink renderer reads that store and sends actions back to the adapter. The thin launcher locates a compatible `dsh` and restores its parent terminal on exit.

## Sessions and rendering

The adapter routes `agent/assistant-stream` frames to the owning agent. Durable assistant settlements include the timed stream. Replaying those records reconstructs thinking and text without duplicating live deltas. Tool-role messages settle tool cards, while `tool/ptc-dispatch-start` and `tool/ptc-dispatch` describe nested calls. Jobs use the owner ID and workflows use the emitting Session object.

Cold session lookup uses `observeSession` and releases the observation after copying the header and events. A fork reads the live session with `readEvents()` and inherits the model selection at the cut. New sessions inherit the configured reasoning effort. The session picker caches up to 50 detached titles by backend identity, session ID and revision. A live session or a changed revision requires a fresh read.

## Agent Notes

The supported graph is Harness `0.2.3-alpha.4`, Cordis `4.2.0-alpha.3` and React `19.3.1`. Harness selects each bundle row from the package chosen by its owning bundle. The TUI uses the base preset registry and packages four public MIT-licensed web preset declarations. The terminal disables their scheduler entry because the scheduler requires a browser connection.

The host constructs sessions through its agent registry. Standalone test fixtures construct the public `Session` from `dsh-session-store` over `ArraySessionData` from `dsh-session-data`. The plugin leaves both services in the host.

The staged manifest pins the host in `engines.dsh`. Harness and Cordis resolve from the host. The replaceable React module in Harness serves its browser client. The terminal tarball bundles patched Ink 7.1.1 for terminal restoration, input scheduling and backpressure. Ink and the TUI resolve React from the installation. The exact-tarball test compares their runtime identities.

MCP status is keyed by server ID. Model catalogs and credential precedence come from their host services. Plugin updates track the version observed on disk separately from the version the host has loaded. The loader waiter follows public Fiber state and retains concurrent edits during rollback.

## Development

`pnpm build:lib:host` builds the plugin with public Harness imports external. `pnpm build:lib:client` checks the renderer graph and produces a separate local build. Vitest resolves public const-enum declarations before isolated transpilation. The clean-room verifier installs the packed bundle into an isolated official CLI and boots direct, explicit-bin and PATH launcher routes in a PTY.

The historical [dependency audit](dependency-audit.json) records the original repository extraction. The workspace manifests and lockfile describe the current graph.
