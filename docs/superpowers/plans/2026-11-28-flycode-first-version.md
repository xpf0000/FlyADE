# FlyCode 首版实施计划

**目标**：打开本地目录后，用自己的 Agent 工作，并在重启后找回原生会话。

**依据**：[项目设计](../specs/2026-11-25-multi-agent-ide-design.md)与[使用反馈](../../comment.md)。

**架构**：Electron 主进程管理 SQLite、项目路径和 Node-PTY。隔离的 React 界面通过白名单 IPC 调用这些能力，用 xterm.js 渲染多个真实终端。Agent 自身保管对话。

- [x] 用测试界定项目路径归一、项目记忆隔离、原生 ID 续接、终端重连和同项目会话互斥。
- [x] 接通 SQLite、Codex / Claude Code 适配器、PTY 与桌面 IPC。新增会话与续接使用清晰的启动参数。
- [x] 做出中文工作台。提供选择文件夹、快捷启动、会话列表、人工关注、上下文预览和手动交接。
- [x] 在真实 Electron 窗口验证空状态、项目操作、本地 Shell、两种 CLI 续接和跨重启保留。构建 macOS 试用包。
