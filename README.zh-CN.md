# FlyADE

[官网](https://flyade.app/zh/) · [下载](https://flyade.app/zh/#download) · [English](README.md) · [问题反馈](https://github.com/xpf0000/FlyADE/issues)

FlyADE 是面向 AI 智能体的开源桌面工作空间。你可以在同一处使用 Codex、Claude Code 等原生命令行工具，沿用已有的账号和会话记录。

按项目组织终端、文件和相关仓库。多个智能体并行工作时，可以在「关注」面板查看哪个任务已完成、哪个需要回复，以及哪项操作正在等待批准。

![FlyADE 中并排运行的 Codex 和 Claude Code 终端，右侧是待处理事项。](docs/images/multi-agent-workspace.png)

## 下载

FlyADE 支持 macOS、Windows 和 Linux。

| 平台 | 下载 |
| --- | --- |
| macOS | [Apple Silicon / Intel 版本](https://github.com/xpf0000/FlyADE/releases/latest) |
| Windows | [x64 安装版 / 便携版](https://github.com/xpf0000/FlyADE/releases/latest) |
| Linux | [x64 / ARM64 DEB 和 RPM 安装包](https://github.com/xpf0000/FlyADE/releases/latest) |

打开 [最新版本发布页面](https://github.com/xpf0000/FlyADE/releases/latest)，展开 **Assets**，选择适合自己操作系统和 CPU 架构的安装包。

打开「设置 → 应用更新 → 检查更新」即可检查新版本。macOS 和 Windows 安装版下载完成后可选择「重启并更新」。Linux 和 Windows 便携版可在同一处下载对应的更新包。

## FlyADE 能帮你做什么

### 整理项目和背景信息

一个开发任务可能同时涉及业务应用、公共框架、后端服务，甚至同一个项目的多个版本。

在一个地方管理本地项目，添加项目说明，记录各个项目之间的关联关系。开始新任务时，可以复用这些背景信息，不必每次都向 Agent 从头解释一遍。

### 更方便地管理多个 Agent 和终端

在同一个工作区运行不同的 AI 编程 CLI，也可以打开普通 Shell 终端。在多个会话之间切换，或者并排查看终端，不必在桌面上打开一堆独立窗口。

**关注**面板集中显示受支持 Agent 的重要状态，例如等待授权、需要回复、完成当前轮次或发生错误。点击提醒即可回到对应终端。

### 浏览文件、编辑代码和处理截图

并不是每次查看或修改文件都需要打开一个完整的 IDE。在终端旁边浏览项目文件、快速编辑代码或 Markdown，并直接预览图片。

遇到需要向 Agent 展示的界面问题时，可以截取窗口或屏幕选区，对截图进行标注，再把截图路径插入当前对话。不必反复切换应用、寻找截图文件。

![截图标注工具中用红框和箭头标出了活动时间线的筛选项。](docs/images/screenshot-annotation.png)

### 查看 Agent 的工作结果

Agent 完成任务后，应该能够方便地找到它生成或修改的文件。

查看某次会话中发生变更的文件，并直接在系统文件管理器中打开，快速定位 Agent 的工作产出。

打开「AI 记忆 → Agent 配置 → 交付文件上报」，为选中的 CLI 安装前置提示词和 MCP 工具，也可以一次配置全部已安装的 CLI。配置支持 Codex、Claude Code、Kimi Code、OpenCode、GitHub Copilot CLI、Antigravity CLI、ZCode、Muse Code、Pi 和 Kiro CLI。配置完成后，从 FlyADE 重新启动或续接 Agent。

前置提示词要求 Agent 在最终答复前调用 `flyade_report_deliverables`，提交已存在文件的绝对路径和可选说明，并核对上报回执。其他项目或 FlyADE 未添加的目录里的文件也会显示在发起任务的会话中。

### 继续之前的对话

按项目查看 Agent 的原生会话历史，按标题搜索、按 Agent 筛选，并通过 Agent 自身的会话机制继续之前的对话。

继续之前的任务，不需要在另一个聊天界面中重新建立对话上下文。

![Atlas Web 的原生会话历史，包含搜索框、智能体筛选和每条会话的继续入口。](docs/images/native-session-history.png)

### 使用 Git worktree 并行处理任务

通过 Git worktree 和独立分支隔离同一个仓库中的并行任务。

本地终端默认在项目目录打开，多个终端可以共用该目录。需要独立分支时，勾选“新建 Git worktree”即可。项目已有终端运行时，新启动的 Agent 会话会使用独立的 worktree。worktree 基于某个提交创建，终端关闭后也会保留在磁盘上。

### 在不同 Agent 之间复用项目知识

使用 **AI 记忆**保存项目约定、常用命令、偏好、决策、操作流程和项目状态等信息。支持全局和项目级记忆，在本机搜索和管理，并通过内置 MCP Server 提供给兼容的 Agent 使用。

如果在任务中途切换 Agent，也可以通过任务交接传递当前进度和下一步计划，减少重复说明。

![AI 记忆图谱及一条项目决策的详情：按工作空间时区整理活动记录。](docs/images/project-memory.png)

## 支持的 AI 编程 CLI

FlyADE 直接运行原生 CLI，使用它们自身的登录认证和会话机制。

| Agent | 官网或官方文档 |
| --- | --- |
| Codex | [官方文档](https://learn.chatgpt.com/docs/codex/cli) |
| Claude Code | [官方文档](https://code.claude.com/docs/en/setup) |
| Kimi Code | [官方文档](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) |
| OpenCode | [官方文档](https://opencode.ai/docs/) |
| GitHub Copilot CLI | [官方文档](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| Antigravity CLI | [官方文档](https://antigravity.google/docs/getting-started?tab=cli) |
| ZCode | [GitHub](https://github.com/zai-org/ZCode) |
| Muse Code | [官方文档](https://dev.meta.ai/docs/muse-code) |
| Pi | [官网](https://pi.dev/) |
| Kiro CLI | [官方文档](https://kiro.dev/docs/getting-started/installation/) |

同时支持普通 Shell 终端。原生历史记录、会话恢复以及自动状态提醒的可用性取决于具体 Agent 及其版本。

FlyADE 提供简体中文和英文界面。

## 开始使用

1. [下载并安装 FlyADE](https://github.com/xpf0000/FlyADE/releases/latest)。
2. 选择「打开文件夹」，添加一个已有的本地项目。
3. 选择已安装的 Agent 启动会话。如果需要安装 Agent，打开「本机 Agent」，点击对应 Agent 旁边的「安装」。
4. 如果 Agent 提示登录，按照其自身的指引完成认证。
5. 开始新任务，或者通过「原生历史」继续之前的对话。

FlyADE 会在内置终端中运行官方 CLI 安装命令，安装结束后刷新 PATH 并重新检测 CLI。

<details>
<summary>CLI 安装环境要求</summary>

FlyADE 会在启动安装命令前重新读取 PATH。如果缺少必需工具，弹窗会显示环境检测结果，提供 [FlyEnv 下载](https://flyenv.com/download)，并支持配置环境后重新检测。

Windows 使用系统自带的 Windows PowerShell；macOS 和 Linux 使用 `/bin/bash`。下表列出 FlyADE 所用安装方式的额外要求。

| CLI | Windows | macOS / Linux |
| --- | --- | --- |
| Codex | Windows 10 1809+，使用官方独立安装程序 | `curl`、`sh`、`tar` |
| Claude Code | Windows 10 1809+，Git Bash 可选 | `curl`，macOS 13+；Linux 发行版要求见官方文档 |
| Kimi Code | 首次启动前需要 Git for Windows 的 Git Bash。自定义路径可设置 `KIMI_SHELL_PATH` | `curl`、`tar`，以及 `shasum` 或 `sha256sum` |
| OpenCode | 官方 x64 或 ARM64 CLI 压缩包 | `curl`、`tar` |
| GitHub Copilot CLI | 可用的 WinGet，或 Node.js 22+ 和 npm | `curl`、`tar` |
| Antigravity CLI | 官方 PowerShell 安装程序 | `curl`、`tar`，官方安装程序会选择适配系统的版本 |
| ZCode | Git。构建需要 Node.js 24.14+、npm 和 pnpm 10.33.2；安装流程会按需准备 Node.js 和 pnpm | 同 Windows。下载便携版 Node.js 时还需要 `curl` 和 `tar` |
| Muse Code | 官方 PowerShell 安装程序 | `curl`、`tar` |
| Pi | 官方 PowerShell 安装程序会按需准备 Node.js。Git Bash 可选 | `curl`、`sh`、`tar`；安装程序会按需准备 Node.js |
| Kiro CLI | Windows 11，官方 MSI 安装包 | `curl`、`unzip`，以及 macOS 的 `shasum` 或 Linux 的 `sha256sum` |

</details>

## 开发

FlyADE 基于 Electron、Vue、xterm.js 和 node-pty 构建。

从源码运行需要 Node.js 24 或更高版本以及 npm：

```sh
git clone https://github.com/xpf0000/FlyADE.git
cd FlyADE
npm ci
npm run dev
```

<details>
<summary>构建桌面安装包</summary>

在 Apple Silicon Mac 上安装依赖后运行：

```sh
npm run package:mac
```

在 Windows x64 上，先安装 Visual Studio C++ 构建工具和 Windows SDK，再在项目目录中使用 PowerShell 执行以下命令。安装包会生成在 `release` 目录。

```powershell
$env:LINK = 'runtimeobject.lib windowsapp.lib'
$env:CL = '/utf-8'
npm.cmd ci
npm.cmd run package:win:installer
```

</details>

<details>
<summary>发布 GitHub Release</summary>

更新 `package.json` 中的版本号，并推送匹配的 `v<版本号>` 标签。GitHub Actions 会构建安装包，并统一发布到 [Releases](https://github.com/xpf0000/FlyADE/releases)。

也可以在分支上手动运行 **Build and release FlyADE** 工作流来验证打包，并从工作流运行记录中下载产物。

</details>

## 反馈与贡献

FlyADE 的出发点很简单：让日常 AI 编程工作少一些窗口切换，少一些重复解释，少一些不必要的操作。

欢迎提交 Bug 反馈、功能建议、翻译和 Pull Request。你可以在 [GitHub Issues](https://github.com/xpf0000/FlyADE/issues) 分享使用体验或提出改进建议。

FlyADE 和 [FlyEnv](https://github.com/xpf0000/FlyEnv) 是同一产品家族中两个独立的开源开发工具。FlyEnv 帮助管理本地开发环境，FlyADE 帮助管理日常 AI 编程工作流。

## 许可与鸣谢

FlyADE 使用 [MIT 许可](LICENSE)，并包含来自 FlyEnv 的组件。

[FlyEnv 组件许可](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono 字体许可](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK 字体许可](assets/fonts/OFL-Noto-CJK.txt)
