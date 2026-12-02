# FlyADE

[简体中文](README.zh-CN.md)

FlyADE is a desktop workspace for developers who use AI coding agents in the terminal. Open a local project, start or resume an agent session, and keep your terminals, files, and project notes in one window.

## What you can do

- **Work in parallel with Git worktrees.** When a project is idle, start a terminal in the project directory or create a worktree. While any terminal is running for that project, each new terminal starts in its own worktree and branch. Worktrees start from a commit and stay on disk after the terminal closes.
- **Pick up an earlier conversation.** Search your project's saved agent sessions by title, filter by agent, and resume a conversation with its original history.
- **See when an agent needs you.** While you work elsewhere, the Attention panel shows when a supported agent asks for approval, needs a reply, or finishes a turn. Click a reminder to return to its terminal.
- **Stop re-explaining your project.** Save conventions, useful commands, and decisions in AI Memory so other agents can reuse them. FlyADE keeps these notes on your machine. When you switch agents mid-task, pass along the current state and next steps.
- **Show the agent what you see.** Browse project files, edit code or Markdown, and preview images next to the terminal. Capture a window or part of the screen, mark it up, and insert the screenshot path into the conversation.

FlyADE works with **Codex, Claude Code, Kimi Code, OpenCode, GitHub Copilot CLI, Antigravity CLI, ZCode, Muse Code, Pi, and Kiro CLI**, as well as regular shell terminals. Automatic reminders depend on the agent and its version. The app is available in English and Simplified Chinese.

## Get started

Open **Local Agents** and click **Install** to run the official installer in FlyADE’s terminal. FlyADE refreshes PATH and checks the CLI when the installer exits. Sign in when you first launch the agent. To run FlyADE from source, you'll need Node.js 24 and npm.

### CLI installation requirements

FlyADE reloads PATH before starting the installer. If a required tool is missing, the dialog shows what it found, links to the [FlyEnv download](https://flyenv.com/download), and lets you check again after setup.

Installers use the built-in Windows PowerShell on Windows and `/bin/bash` on macOS and Linux. The table lists the additional requirements for the installer FlyADE uses.

| CLI | Windows | macOS / Linux |
| --- | --- | --- |
| [Codex](https://learn.chatgpt.com/docs/codex/cli) | Windows 10 1809+, official standalone installer | `curl`, `sh`, `tar` |
| [Claude Code](https://code.claude.com/docs/en/setup) | Windows 10 1809+, optional Git Bash | `curl`, macOS 13+. See the official docs for Linux distribution requirements. |
| [Kimi Code](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) | Git Bash from Git for Windows before first launch. Set `KIMI_SHELL_PATH` for a custom location. | `curl`, `tar`, and either `shasum` or `sha256sum` |
| [OpenCode](https://opencode.ai/docs/) | Official x64 or ARM64 CLI archive | `curl`, `tar` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) | Working WinGet, or Node.js 22+ with npm | `curl`, `tar` |
| [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli) | Official PowerShell installer | `curl`, `tar`. The official installer selects the appropriate build. |
| [ZCode](https://github.com/zai-org/ZCode/blob/v4.0.0/apps/zcode-cli/docs/usage/01-quickstart.md) | Git. The build uses Node.js 24.14+, npm, and pnpm 10.33.2. The installer supplies Node.js and pnpm as needed. | Same requirements, plus `curl` and `tar` when downloading portable Node.js. |
| [Muse Code](https://dev.meta.ai/docs/muse-code) | Official PowerShell installer | `curl`, `tar` |
| [Pi](https://pi.dev/) | Official PowerShell installer supplies Node.js as needed. Git Bash is optional. | `curl`, `sh`, `tar`. The installer supplies Node.js as needed. |
| [Kiro CLI](https://kiro.dev/docs/getting-started/installation/) | Windows 11, official MSI installer | `curl`, `unzip`, plus `shasum` on macOS or `sha256sum` on Linux |

### Run FlyADE from source

```sh
git clone https://github.com/xpf0000/FlyADE.git
cd FlyADE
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

### GitHub Releases

For a new release, update the version in `package.json` and push the matching `v<version>` tag. GitHub Actions builds all installers and publishes them together on [Releases](https://github.com/xpf0000/FlyADE/releases). Run **Build and release FlyADE** manually on a branch to test packaging and download the installers from the workflow run.

## License and credits

FlyADE is available under the MIT License and includes components from FlyEnv. [MIT License](LICENSE) · [FlyEnv license](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono font license](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK font license](assets/fonts/OFL-Noto-CJK.txt)
