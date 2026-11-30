# 用户回复

From running several agents daily: the gain is real, but the bottleneck becomes noticing which session is blocked on you. I'd make "waiting on human" a first-class state in the workspace before building cross-agent coordination.

I've been building something close to this in OmniGet (open source, Tauri): workspaces tied to a folder, native Claude Code / Codex / Gemini CLI sessions in real terminals on a canvas, and cords so agents can ask each other things. Happy to compare notes on what worked and what didn't.

shared memory is the one i'd pay for. terminals are mostly solved, but every agent relearning the same project rules from zero is where my time goes. i ended up with one plain rules file they all read, low tech but it survives switching tools

the shared memory bullet is the one i'd bet on, session management is mostly a solved tab. when two agents write conflicting notes into that shared memory, who wins?

Same need here. I switch between Claude Code and Codex on the same project, and the painful part is not the terminal — it's every agent relearning the project rules from zero. Shared memory plus session management would be the killer feature for me; if the workspace kept one living set of project notes that all the agents read and updated, that alone would save more time than any new UI.

would u show which shared memories each agent used, and let people remove one across all sessions? shared mistakes seem worth making easy to undo

Sessions that survive a restart are the whole product for me. Losing the context every time I close the tab kills the workspace.