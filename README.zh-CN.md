# FlyCode

[English](README.md)

FlyCode 是给在终端里使用 AI 编程助手的开发者做的桌面工作台。打开一个本地项目，就能在同一个窗口里启动或继续 Agent 会话、查看文件、使用终端和查阅项目记忆。

## 能帮你做什么

- **用 Git worktree 并行工作。** 项目空闲时，可以在项目目录或新建 worktree 中启动终端。只要该项目已有终端在运行，每个新终端都会在独立的 worktree 和分支里启动。worktree 从当前提交创建，退出终端后会保留。
- **接着上次的对话做。** 按项目查看 Agent 保存的会话，按标题搜索或按 Agent 筛选，选中后从原来的对话继续。
- **及时知道什么时候需要你。** 去做别的事时，支持的 Agent 遇到待审批、待回复或完成本轮工作，会出现在「关注」里。点一下提醒，就能回到对应终端。
- **少重复交代项目背景。** 把项目约定、常用命令和关键决策记在「AI 记忆」里。记忆保存在本机，换 Agent 也能复用。中途切换 Agent 时，还可以把当前进度和下一步一起交接过去。
- **把看到的问题直接交给 Agent。** 在终端旁边浏览项目、编辑代码或 Markdown、预览图片。发现界面问题，可以截取窗口或选区，标注后把截图路径插入对话。

支持 **Codex、Claude Code、Kimi Code、OpenCode、GitHub Copilot CLI、Antigravity CLI、ZCode、Muse Code、Pi 和 Kiro CLI**，也能打开普通终端。自动提醒的可用性取决于 Agent 及其版本。应用提供简体中文和英文界面。

## 开始使用

在「本机 Agent」中点击「安装」，FlyCode 会在内置终端运行官方安装命令，结束后刷新 PATH 并检测 CLI。首次启动 Agent 时按提示登录。从源码运行 FlyCode 需要 Node.js 24 和 npm。

### CLI 安装环境

FlyCode 在启动安装命令前重新读取 PATH。缺少必需工具时，弹窗会列出检测结果，提供 [FlyEnv 下载](https://flyenv.com/download)，并可在配置好环境后重新检测并安装。

Windows 安装使用系统自带的 Windows PowerShell。macOS 和 Linux 安装使用 `/bin/bash`。下表列出 FlyCode 所用安装方式的额外要求。

| CLI | Windows | macOS / Linux |
| --- | --- | --- |
| [Codex](https://learn.chatgpt.com/docs/codex/cli) | Windows 10 1809+，使用官方独立安装脚本 | `curl`、`sh`、`tar` |
| [Claude Code](https://code.claude.com/docs/en/setup) | Windows 10 1809+，Git Bash 可选 | `curl`，macOS 13+，Linux 发行版要求见官方文档 |
| [Kimi Code](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) | 首次启动前需要 Git for Windows 的 Git Bash。自定义路径可设 `KIMI_SHELL_PATH` | `curl`、`tar`，以及 `shasum` 或 `sha256sum` |
| [OpenCode](https://opencode.ai/docs/) | 使用官方 x64 或 ARM64 CLI 压缩包 | `curl`、`tar` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) | 可用的 WinGet，或 Node.js 22+ 和 npm | `curl`、`tar` |
| [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli) | 使用官方 PowerShell 安装脚本 | `curl`、`tar`，官方脚本选择适配系统的发布包 |
| [ZCode](https://github.com/zai-org/ZCode/blob/v4.0.0/apps/zcode-cli/docs/usage/01-quickstart.md) | Git。构建需要 Node.js 24.14+、npm 与 pnpm 10.33.2，安装流程会准备缺少的 Node.js 和 pnpm | 同 Windows。下载便携 Node.js 时还需要 `curl` 和 `tar` |
| [Muse Code](https://dev.meta.ai/docs/muse-code) | 官方 PowerShell 安装脚本 | `curl`、`tar` |
| [Pi](https://pi.dev/) | 官方 PowerShell 脚本按需安装 Node.js。Git Bash 可选 | `curl`、`sh`、`tar`。安装脚本按需安装 Node.js |
| [Kiro CLI](https://kiro.dev/docs/getting-started/installation/) | Windows 11，官方 MSI 安装包 | `curl`、`unzip`，以及 macOS 的 `shasum` 或 Linux 的 `sha256sum` |

### 从源码运行 FlyCode

```sh
git clone https://github.com/xpf0000/FlyCode.git
cd FlyCode
npm ci
npm run dev
```

在 FlyCode 里选择「打开文件夹」，添加一个已有项目。选一个 Agent 开始新会话，或从「原生历史」接着上次的对话做。

<details>
<summary>构建桌面安装包</summary>

在 Apple Silicon Mac 上安装依赖后，运行 `npm run package:mac`。

在 Windows x64 上，先安装 Visual Studio C++ 构建工具和 Windows SDK，再在项目目录里用 PowerShell 执行以下命令。安装包生成在 `release` 目录。

```powershell
$env:LINK = 'runtimeobject.lib windowsapp.lib'
$env:CL = '/utf-8'
npm.cmd ci
npm.cmd run package:win:installer
```

</details>

### GitHub 发布

推送与 `package.json` 版本匹配的标签（例如 `v0.3.7`），GitHub Actions 会构建三个平台的安装包，并统一发布到 [Releases](https://github.com/xpf0000/FlyCode/releases)。也可以在分支上手动运行 **Build and release FlyCode** 验证打包，从运行记录下载产物。

## 许可与鸣谢

FlyCode 使用 MIT 许可，并包含来自 FlyEnv 的组件。 [MIT 许可](LICENSE) · [FlyEnv 许可](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono 字体许可](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK 字体许可](assets/fonts/OFL-Noto-CJK.txt)
