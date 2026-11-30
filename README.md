# FlyCode

把本地项目、Agent 会话、文件和可复用的项目记忆放在一个桌面工作台。

## 开始使用

在 Apple Silicon Mac 上解压 [FlyCode 0.3.0](release/0.3.0/FlyCode-0.3.0-mac-arm64.zip)，然后在 Finder 双击其中的 `FlyCode.app`。点击「打开文件夹」添加项目。左侧「＋」可输入路径和项目说明，**⌘O** 可打开另一个项目。新版沿用本机项目和会话索引。

- **开始工作** — 一处启动 Codex、Claude Code、Kimi Code、OpenCode、GitHub Copilot CLI 和本地终端。使用本机安装和登录。**⌘K** 打开启动选项。YOLO 仅在显式选择的这次会话中生效，各 Agent 按自身权限规则处理。Kimi 仍可能针对高风险操作和问题询问。Kimi 和 Copilot 的首条任务会作为草稿准备好，可在终端粘贴后发送。
- **找回原生会话** — 在项目页点「原生历史」，按标题搜索或按 Agent 筛选，点击「继续」。终端里建立的会话在 Agent 写入原生历史后也会列出。手动关联入口在原生历史底部。
- **查看和编辑文件** — **⌘E** 打开项目文件，点开 Markdown 和代码，在 Monaco 编辑器里用 **⌘S** 保存。可新建、重命名、复制、剪切、粘贴和移到废纸篓，也可从 Finder 导入。二进制文件可由系统应用打开。
- **交给终端** — 把项目树或 Finder 的文件和文件夹拖到正在运行的终端，即可插入引用路径。「截图到终端」会把确认后的 PNG 路径放到光标位置。检查后按 Enter 发送。点击「截图」后，可在同一界面拖动框选区域或单击高亮窗口，再标注、保存或另存。
- **设置** — 从顶部的设置按钮或 **⌘,** 打开。中英文语言包按需加载。工作台和终端可分别选择浅色、深色或跟随系统。截图设置可录制全局快捷键、打开截图文件夹或清理默认保存的截图。截图保存后会打开所在文件夹并选中图片。左侧「截图文件」可在应用内管理默认截图文件夹，最新的截图排在前面。
- **AI 记忆** — 顶部书本图标打开记忆中心。可从 3D 星图或列表搜索、查看和编辑项目及全局记忆。可配置 Codex、Claude Code、Kimi Code、OpenCode 和 GitHub Copilot CLI 使用本地 MCP 服务，查看调用记录，备份与恢复记忆。
- **复用记忆和交接** — 预览项目说明和共享记忆后，可随首条消息发送。「关注」汇总手动标记和异常退出的会话。换 Agent 时可以手动交接进度和下一步。

Windows 上使用 Ctrl 代替上述快捷键的 ⌘，可从资源管理器拖入文件。内置终端使用 Windows PowerShell，按 Ctrl+J 插入新行。选中终端文字时按 Ctrl+C 复制，未选中文字时按 Ctrl+C 中断。启动和「重新检测」时会读取系统和用户环境变量，更新 PATH 后查找已安装的 Agent。通过 `.cmd` 或 `.bat` 启动的 Agent 会把首条消息放入终端草稿，检查后可粘贴并发送。

项目和会话索引保存在应用数据目录下的 `workspace.sqlite`。macOS 为 `~/Library/Application Support/FlyCode`，Windows 为 `%APPDATA%\FlyCode`。首次打开新版时，已有共享记忆会迁入同一目录下的 `ai-memory`，原笔记仍留在 SQLite 中备查。MCP 只在本机环回地址监听，需要连接令牌。可在记忆中心恢复 FlyEnv 格式的备份，恢复前会确认并备份当前记忆。

## 从源码运行

需要 Node.js 24。运行 `npm ci`，然后运行 `npm run dev`。在 macOS 上运行 `npm run package:mac -- --config.directories.output=release/0.3.0` 构建 Apple Silicon 试用包。

在 Windows x64 上使用 PowerShell 执行以下命令构建 NSIS 安装包。完成后运行 `release\FlyCode-Setup-0.3.0.exe`，可在向导中选择安装目录。

```powershell
$env:LINK = 'runtimeobject.lib windowsapp.lib'
$env:CL = '/utf-8'
npm.cmd ci
npm.cmd run package:win:installer
```

运行 `npm.cmd run package:win` 可生成免安装试用目录，入口为 `release\win-unpacked\FlyCode.exe`。

`npm test` 验证存储、文件操作、历史匹配、终端和记忆引擎。构建后，`npm run test:desktop` 和 `npm run test:expansion` 验证桌面交互，`npm run test:settings` 和 `npm run test:memory-center` 验证设置与记忆中心。`npm run test:terminal-fit` 验证终端尺寸，`npm run test:terminal-links` 验证链接确认及浏览器调用。`npm run test:capture` 用合成屏幕验证选区、单窗口、标注及终端粘贴。`npm run test:native` 可用临时 Agent 配置和本地模型服务验证真实 CLI 的会话续接。

## 截图与桌面平台

截图选区和标注复用 FlyEnv 修订 `a158622` 的实现，源码和许可位于 `ui/flyenv-capture/`。鼠标下的窗口及其画面由 FlyEnv 同款 Node 原生插件提供。Windows 主显示器优先用该插件采集，macOS 桌面以及插件覆盖之外的显示器使用 Electron 屏幕源。清理范围是应用数据下 `captures` 文件夹内由 FlyCode 保存的默认截图。

Windows 原生截图插件需要 Visual Studio C++ 构建工具和 Windows SDK。PowerShell 环境变量同步参考了 FlyEnv 的 `src/shared/EnvSyncLocal.ts`，许可随项目保存在 [FlyEnv 许可](ui/flyenv-capture/LICENSE.flyenv.txt)。Linux 的屏幕源由 Electron 和桌面环境提供。

## 终端渲染

终端打开后按需加载 xterm.js WebGL 插件，初始化失败或上下文丢失时回到默认渲染。随应用打包 JetBrains Mono 和用于中日韩字符的 Noto Sans Mono CJK 子集，字体从本地加载。许可文件位于 `assets/fonts/`。Noto 字体取自修订 `f8d1575`，保留中日韩文字与常用全角标点，转换为 WOFF2 后以 FlyCode Terminal CJK 名称分发。[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) · [Noto CJK 源文件](https://github.com/notofonts/noto-cjk/blob/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/Mono/NotoSansMonoCJKsc-Regular.otf)
