# 插件架构

[English](architecture.md) · 中文

## 职责

官方 Harness 进程负责 Agent 循环、模型路由、工具执行、凭据与持久化。`tui` profile 通过 Cordis 加载插件。宿主适配层为每个会话维护状态，React/Ink 渲染器读取状态并把用户操作发回适配层。薄启动器定位兼容的 `dsh`，并在退出时恢复父终端。

## 会话与渲染

适配层将 `agent/assistant-stream` 帧分发给所属 Agent。持久化的助手消息包含带时间信息的流，回放时据此恢复推理与正文，避免重复显示实时增量。工具角色消息结算工具卡片，`tool/ptc-dispatch-start` 与 `tool/ptc-dispatch` 记录嵌套调用。后台任务按所有者 ID 过滤，工作流按发出事件的 Session 对象过滤。

读取冷会话时，适配层调用 `observeSession`，复制会话头和事件后释放观察句柄。分支通过 `readEvents()` 读取存活会话，继承切点处的模型选择。新会话继承已配置的推理档位。会话面板最多缓存 50 条独立标题，缓存键包含后端身份、会话 ID 和修订号。存活会话或修订变化时会重新读取。

## Agent Notes

当前依赖图锁定 Harness `0.2.3-alpha.4`、Cordis `4.2.0-alpha.3` 和 React `19.3.1`。Harness 按所属 Bundle 选择插件行对应的包。TUI 复用 base 的预设注册表，随包提供四套公开的 MIT 授权 Web 预设声明。调度服务依赖浏览器连接，因此终端禁用相应的预设行。

宿主通过 Agent 注册表创建会话。独立测试使用 `dsh-session-data` 的 `ArraySessionData` 和 `dsh-session-store` 的公开 `Session` 构造会话，插件运行时复用宿主服务。

发布包通过 `engines.dsh` 指定宿主版本，Harness 和 Cordis 由宿主提供。Harness 可替换的 React 模块用于浏览器客户端。终端 tarball 内置打过补丁的 Ink 7.1.1，用于终端恢复、输入调度和背压处理。Ink 与 TUI 从安装环境解析 React，精确 tarball 测试核对两者的运行时身份。

MCP 按服务器 ID 提供状态，模型目录与凭据优先级由宿主服务提供。插件更新分别记录磁盘版本与宿主已加载的版本。适配层监听公开的 Fiber 状态，回滚时保留并发写入的修改。

## 开发

`pnpm build:lib:host` 构建宿主插件，保留外部 Harness 导入。`pnpm build:lib:client` 检查渲染器依赖并生成独立的本地构建。Vitest 在单文件转译前解析公开的 const enum 声明。干净安装测试将打好的包安装到隔离的官方 CLI，通过 PTY 校验宿主直启、显式指定宿主路径和 PATH 查找三种入口。

[历史依赖审计](dependency-audit.json)记录最初拆库时的边界。当前依赖图以工作区清单和锁文件为准。
