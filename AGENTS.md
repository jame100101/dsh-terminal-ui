# DSH TUI plugin repository

This repository owns an out-of-tree TUI plugin for official DeepSeek Harness. Read [architecture](docs/architecture.md) before changing integration code.

- Use public npm Harness/Cordis APIs at the pinned versions. Never vendor Harness runtime, import its source, or add singleton-sensitive runtime copies.
- Preserve TUI behavior and the preset, resume/fork, jobs ownership and workflow isolation regression assertions.
- Keep the bundle patch, thin launcher and patched Ink packaging covered by exact-tarball official clean-room tests.
- Run `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm verify:repo` and documentation checks before pushing. CI owns the Windows/Linux/macOS matrix. Report only executed evidence.
- Update English and Chinese documentation together; keep comments local and explain non-obvious ownership. Record architectural decisions in Agent Notes.
- Keep temporary data and credentials out of Git and packages. Do not delete user-owned untracked files.
- Harness upgrades use dependency upgrades plus adapter compatibility tests, not upstream source merges.
- Published tags identify their npm source commit. Do not move tags, publish npm packages, change dist-tags or GitHub Releases without an explicit request.

## Integration and code review

- Validate the host plugin contract at entry and report incompatible host versions explicitly. Check CLI arguments, external configuration, environment variables, credentials, filesystem paths, PTY and child-process I/O, and external JSON where they enter the system. Keep credential masking and secret redaction intact.
- Narrow external events in the adapter. Inside typed modules, use optional access, defaults and runtime checks only where the type allows a meaningful absence or alternative. Remove compatibility branches for superseded host versions.
- Handle recoverable boundary failures with context. Let unexpected failures surface. Empty catch blocks and fabricated results that conceal errors are forbidden.
- Inline trivial single-use wrappers, remove pass-through files and speculative abstractions, and keep comments that explain constraints or ownership. Do not use `any`, `as unknown as`, `@ts-ignore`, `@ts-expect-error`, or weakened or deleted assertions to make checks pass.
- Preserve terminal restoration on exit, interruption, suspension, SIGTERM and uncaught exceptions, including alternate-screen, mouse-tracking, bracketed-paste and SGR state. Preserve Windows and POSIX path handling, child-process cleanup and real PTY replay fidelity.
