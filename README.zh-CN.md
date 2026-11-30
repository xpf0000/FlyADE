# FlyCode

[English](README.md)

FlyCode 是给在终端里使用 AI 编程助手的开发者做的桌面工作台。打开一个本地项目，就能在同一个窗口里启动或继续 Agent 会话、查看文件、使用终端和查阅项目记忆。

## 能帮你做什么

- **在不同项目之间切换。** 用本机已安装、已登录的 CLI 启动 Agent，随时切回正在运行的终端，也可以分屏同时查看两个终端。
- **接着上次的对话做。** 按项目查看 Agent 保存的会话，按标题搜索或按 Agent 筛选，选中后从原来的对话继续。
- **及时知道什么时候需要你。** 去做别的事时，支持的 Agent 遇到待审批、待回复或完成本轮工作，会出现在「关注」里。点一下提醒，就能回到对应终端。
- **少重复交代项目背景。** 把项目约定、常用命令和关键决策记在「AI 记忆」里。记忆保存在本机，换 Agent 也能复用。中途切换 Agent 时，还可以把当前进度和下一步一起交接过去。
- **把看到的问题直接交给 Agent。** 在终端旁边浏览项目、编辑代码或 Markdown、预览图片。发现界面问题，可以截取窗口或选区，标注后把截图路径插入对话。

支持 **Codex、Claude Code、Kimi Code、OpenCode、GitHub Copilot CLI 和 Antigravity CLI**，也能打开普通终端。自动提醒的可用性取决于 Agent 及其版本。应用提供简体中文和英文界面。

## 开始使用

先安装你想用的 Agent CLI 并完成登录。从源码运行 FlyCode 需要 Node.js 24 和 npm。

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

## 许可与鸣谢

FlyCode 使用 MIT 许可，并包含来自 FlyEnv 的组件。 [MIT 许可](LICENSE) · [FlyEnv 许可](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono 字体许可](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK 字体许可](assets/fonts/OFL-Noto-CJK.txt)
