# FlyCode

[简体中文](README.zh-CN.md)

FlyCode is a desktop workspace for developers who use AI coding agents in the terminal. Open a local project, start or resume an agent session, and keep your terminals, files, and project notes in one window.

## What you can do

- **Move between projects without losing your place.** Start agents using your existing CLI installations and sign-ins. Switch between running terminals or see two side by side.
- **Pick up an earlier conversation.** Search your project's saved agent sessions by title, filter by agent, and resume a conversation with its original history.
- **See when an agent needs you.** While you work elsewhere, the Attention panel shows when a supported agent asks for approval, needs a reply, or finishes a turn. Click a reminder to return to its terminal.
- **Stop re-explaining your project.** Save conventions, useful commands, and decisions in AI Memory so other agents can reuse them. FlyCode keeps these notes on your machine. When you switch agents mid-task, pass along the current state and next steps.
- **Show the agent what you see.** Browse project files, edit code or Markdown, and preview images next to the terminal. Capture a window or part of the screen, mark it up, and insert the screenshot path into the conversation.

FlyCode works with **Codex, Claude Code, Kimi Code, OpenCode, GitHub Copilot CLI, and Antigravity CLI**, as well as regular shell terminals. Automatic reminders depend on the agent and its version. The app is available in English and Simplified Chinese.

## Get started

Install and sign in to the CLI for an agent you want to use. To run FlyCode from source, you'll need Node.js 24 and npm.

```sh
git clone https://github.com/xpf0000/FlyCode.git
cd FlyCode
npm ci
npm run dev
```

Select **Open folder** to add an existing project. Pick an agent to start a new session, or choose **Native history** to continue where you left off.

<details>
<summary>Build a desktop package</summary>

On Apple Silicon macOS, run `npm run package:mac` after installing dependencies.

On Windows x64, install Visual Studio C++ Build Tools and the Windows SDK. Run these commands in PowerShell from the project directory. The installer appears in `release`.

```powershell
$env:LINK = 'runtimeobject.lib windowsapp.lib'
$env:CL = '/utf-8'
npm.cmd ci
npm.cmd run package:win:installer
```

</details>

## License and credits

FlyCode is available under the MIT License and includes components from FlyEnv. [MIT License](LICENSE) · [FlyEnv license](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono font license](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK font license](assets/fonts/OFL-Noto-CJK.txt)
