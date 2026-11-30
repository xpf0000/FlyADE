# FlyEnv AI Memory

The JavaScript engine modules, MCP tool schemas, audit and rules assets come from the
FlyEnv checkout at `a158622d`. See the [BSD 3-Clause license](LICENSE).
The engine sources correspond to `plugins/ai-memory/{fork,core,shared.ts}` and
the audit corresponds to `src/main/core/PluginMCPAudit.ts`. The tool definitions
come from the plugin manifest. The JavaScript modules were transformed from
TypeScript with Node's `stripTypeScriptTypes` in `transform` mode and local ESM
imports use explicit `.mjs` extensions.

FlyCode adds a trusted SQLite migration path to MemoryEngine, ProjectRegistry and
RecordStore. The public five-tool protocol and FlyEnv backup format are unchanged.
The memory rules refer to the FlyCode runtime and keep the compatible tool names.
