# @deepseek-ai/dsh-tui

终端界面的私有工作区实现，随 `@jame100101/dsh-tui@0.4.0-alpha.1` 交付。[English](README.md)

宿主入口通过 Harness 公共 SDK 创建和恢复会话 Agent，将会话事件、待审批请求、模型选择以及属于该会话的后台任务写入 TUI 状态。React 和 Ink 据此绘制终端。管道模式将同一套会话历史输出为纯文本。

图片在提交前保留于草稿。对于支持图片输入的模型，适配层提交图片内容块。会话历史记录已提交的消息，输入区管理草稿引用。

在仓库根目录运行 `pnpm build` 构建两个入口。npm 包包含宿主构建和打过补丁的 Ink，独立的渲染器构建用于验证客户端依赖。[架构](../../../docs/architecture.zh.md) · [安装与测试](../../../README.zh.md)
