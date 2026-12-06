# @deepseek-ai/dsh-tui

Private workspace implementation of the terminal surface shipped in `@jame100101/dsh-tui@0.4.0-alpha.2`. [中文](README.zh.md)

The host entry creates and restores session-scoped agents through the public Harness SDK. It projects session events, pending approvals, model selection and owner-scoped jobs into the TUI store. React and Ink render that store for a terminal. The pipe entry folds the same session history into plain text.

Image attachments stay in the draft until submission. The adapter sends image content blocks to models that accept images. Session history records the submitted message, while the composer keeps only its draft references.

Build both entry points from the workspace root with `pnpm build`. The npm bundle contains the host build and patched Ink. The separate renderer build checks the client import graph. [Architecture](../../../docs/architecture.md) · [Installation and tests](../../../README.md)
