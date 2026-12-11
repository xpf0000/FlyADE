# FlyADE

[Website](https://flyade.app/) · [Download](https://flyade.app/#download) · [简体中文](README.zh-CN.md) · [Issues](https://github.com/xpf0000/FlyADE/issues)

FlyADE is an open-source desktop workspace for AI agents. Run Codex, Claude Code, and other native CLI tools with the accounts and session history you already use.

Keep terminals, files, and related repositories together by project. When several agents are running, the **Attention** panel shows which tasks have finished, which agents have questions, and which actions need your approval.

![Codex and Claude Code running side by side in FlyADE, with the Attention queue on the right.](docs/images/multi-agent-workspace.png)

## Download

FlyADE is available for macOS, Windows, and Linux.

| Platform | Download |
| --- | --- |
| macOS | [Apple Silicon / Intel builds](https://github.com/xpf0000/FlyADE/releases/latest) |
| Windows | [x64 installer / portable version](https://github.com/xpf0000/FlyADE/releases/latest) |
| Linux | [x64 / ARM64 DEB and RPM packages](https://github.com/xpf0000/FlyADE/releases/latest) |

Open the [latest release](https://github.com/xpf0000/FlyADE/releases/latest), expand **Assets**, and download the package for your operating system and CPU architecture.

Open **Settings → App updates → Check for updates** to update FlyADE. On macOS and the Windows installer edition, choose **Restart and update** when the download finishes. On Linux and Windows portable, download the package for your installation.

## What FlyADE helps with

### Keep your projects organized

A single development task can involve a business application, a shared framework, backend services, or multiple versions of the same project.

Manage local projects in one place, add project descriptions, and record relationships between projects. Reuse that context instead of explaining the same background to every agent whenever you start a new task.

### Manage multiple agents and terminals

Run AI coding CLIs and regular shell terminals in one workspace. Switch between sessions or view terminals side by side instead of juggling separate windows across your desktop.

The **Attention** panel helps you see when supported agents need approval, are waiting for a reply, have finished a turn, or encounter an error. Select a reminder to return to the corresponding terminal.

### Browse files, edit code, and capture screenshots

Not every small file operation needs a full IDE. Browse project files, make quick edits to code or Markdown, and preview images alongside your terminals.

When you need to show an agent a visual issue, capture a window or a screen region, annotate the screenshot, and insert its file path into the conversation. You can keep working without searching through folders or repeatedly switching applications.

![A red box and arrow mark the activity timeline filters in the screenshot annotation tool.](docs/images/screenshot-annotation.png)

### Find what your agents have done

After an agent works on a task, finding the files it produced or modified should be straightforward.

Review the files changed during a session and open them directly in your system file manager.

In **AI Memory → Agent setup → Deliverable reporting**, install the MCP tool and startup instructions for a selected CLI or for all detected CLIs. Setup supports Codex, Claude Code, Kimi Code, OpenCode, GitHub Copilot CLI, Antigravity CLI, ZCode, Muse Code, Pi, and Kiro CLI. Relaunch or resume the Agent in FlyADE to apply the setup.

The instructions ask the Agent to call `flyade_report_deliverables` before its final answer, providing absolute paths to existing files and optional descriptions, then checking the tool receipt. The originating session shows the files even when they belong to another project or a folder outside FlyADE.

### Pick up where you left off

Search native agent session history by project and title, filter conversations by agent, and resume a previous session using the agent's own session history.

Continue an earlier task without having to recreate the conversation in a separate chat interface.

![Native session history for Atlas Web, with search, an agent filter, and a Resume action for each session.](docs/images/native-session-history.png)

### Work in parallel with Git worktrees

Use Git worktrees and separate branches to isolate parallel tasks within the same repository.

Local terminals open in the project directory by default and can share it. Select the Git worktree option when you want a separate branch. New agent sessions use a separate worktree when the project already has an active terminal. Worktrees are created from a commit and remain on disk after the terminal closes.

### Reuse knowledge across agents

Save project conventions, useful commands, preferences, decisions, procedures, and project state in **AI Memory**. Organize memories at global or project scope, search and manage them locally, and make them available to compatible agents through the built-in MCP server.

When switching agents during a task, use handoff to pass along the current progress and next steps.

![The AI Memory graph with a saved project decision to group activity by the workspace time zone.](docs/images/project-memory.png)

## Supported AI coding CLIs

FlyADE runs the native CLI tools, using their existing authentication and session mechanisms.

| Agent | Official website or documentation |
| --- | --- |
| Codex | [Documentation](https://learn.chatgpt.com/docs/codex/cli) |
| Claude Code | [Documentation](https://code.claude.com/docs/en/setup) |
| Kimi Code | [Documentation](https://moonshotai.github.io/kimi-code/en/guides/getting-started.html) |
| OpenCode | [Documentation](https://opencode.ai/docs/) |
| GitHub Copilot CLI | [Documentation](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| Antigravity CLI | [Documentation](https://antigravity.google/docs/getting-started?tab=cli) |
| ZCode | [GitHub](https://github.com/zai-org/ZCode) |
| Muse Code | [Documentation](https://dev.meta.ai/docs/muse-code) |
| Pi | [Website](https://pi.dev/) |
| Kiro CLI | [Documentation](https://kiro.dev/docs/getting-started/installation/) |

Regular shell terminals are also supported. Native history, session resumption, and automatic attention reminders depend on the individual agent and its version.

FlyADE is available in English and Simplified Chinese.

## Getting started

1. [Download and install FlyADE](https://github.com/xpf0000/FlyADE/releases/latest).
2. Choose **Open folder** to add an existing local project.
3. Select an installed agent to start a session. If you need to install one, open **Local Agents** and click **Install** next to the agent you want to use.
4. Follow the agent's own sign-in instructions if prompted.
5. Start a new task, or select **Native history** to resume an earlier conversation.

FlyADE runs the official CLI installers in its built-in terminal, refreshes PATH, and checks the CLI after installation finishes.

<details>
<summary>CLI installation requirements</summary>

FlyADE reloads PATH before starting the installer. If a required tool is missing, the dialog shows the detected environment, links to the [FlyEnv download](https://flyenv.com/download), and lets you check again after setup.

Installers use the built-in Windows PowerShell on Windows and `/bin/bash` on macOS and Linux. The table lists additional requirements for the installation methods FlyADE uses.

| CLI | Windows | macOS / Linux |
| --- | --- | --- |
| Codex | Windows 10 1809+, official standalone installer | `curl`, `sh`, `tar` |
| Claude Code | Windows 10 1809+, optional Git Bash | `curl`, macOS 13+. See official documentation for Linux requirements. |
| Kimi Code | Git Bash from Git for Windows before first launch. Set `KIMI_SHELL_PATH` for a custom location. | `curl`, `tar`, and either `shasum` or `sha256sum` |
| OpenCode | Official x64 or ARM64 CLI archive | `curl`, `tar` |
| GitHub Copilot CLI | Working WinGet, or Node.js 22+ with npm | `curl`, `tar` |
| Antigravity CLI | Official PowerShell installer | `curl`, `tar`. The official installer selects the appropriate build. |
| ZCode | Git. Building requires Node.js 24.14+, npm, and pnpm 10.33.2. The installer supplies Node.js and pnpm as needed. | Same requirements, plus `curl` and `tar` when downloading portable Node.js. |
| Muse Code | Official PowerShell installer | `curl`, `tar` |
| Pi | Official PowerShell installer supplies Node.js as needed. Git Bash is optional. | `curl`, `sh`, `tar`. The installer supplies Node.js as needed. |
| Kiro CLI | Windows 11, official MSI installer | `curl`, `unzip`, plus `shasum` on macOS or `sha256sum` on Linux |

</details>

## Development

FlyADE is built with Electron, Vue, xterm.js, and node-pty.

To run from source, install Node.js 24 or later and npm:

```sh
git clone https://github.com/xpf0000/FlyADE.git
cd FlyADE
npm ci
npm run dev
```

<details>
<summary>Build a desktop package</summary>

On Apple Silicon macOS, run the following after installing dependencies:

```sh
npm run package:mac
```

On Windows x64, install Visual Studio C++ Build Tools and the Windows SDK, then run these commands in PowerShell from the project directory. The installer appears in `release`.

```powershell
$env:LINK = 'runtimeobject.lib windowsapp.lib'
$env:CL = '/utf-8'
npm.cmd ci
npm.cmd run package:win:installer
```

</details>

<details>
<summary>Publish a GitHub release</summary>

Update the version in `package.json` and push the matching `v<version>` tag. GitHub Actions builds the installers and publishes them together on [Releases](https://github.com/xpf0000/FlyADE/releases).

Run **Build and release FlyADE** manually on a branch to test packaging and download the installers from the workflow run.

</details>

## Feedback and contributions

FlyADE is built around a simple idea: fewer window switches, fewer repeated explanations, and fewer unnecessary steps in your daily AI coding workflow.

Bug reports, feature suggestions, translations, and pull requests are welcome. Share your experience or suggest improvements in [GitHub Issues](https://github.com/xpf0000/FlyADE/issues).

FlyADE and [FlyEnv](https://github.com/xpf0000/FlyEnv) are independent open-source developer tools in the same product family. FlyEnv helps manage your local development environment; FlyADE helps manage your everyday AI coding workflow.

## License and credits

FlyADE is available under the [MIT License](LICENSE) and includes components from FlyEnv.

[FlyEnv component license](ui/flyenv-capture/LICENSE.flyenv.txt) · [JetBrains Mono font license](assets/fonts/OFL-JetBrains-Mono.txt) · [Noto Sans Mono CJK font license](assets/fonts/OFL-Noto-CJK.txt)
