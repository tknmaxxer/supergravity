# supergravity

Port of omp-superkit's SUPER/Superstack workflows, per-model presets (Gemini 4 Neon, Carbon, Hydrogen, Orchestrator; Claude Opus and Sonnet 5.5) and Eval code mode to an Antigravity CLI (`agy`) plugin.

## Commands

Defined as tasks in `mise.toml`; `mise tasks` lists them.

- Regenerate preset and library: `mise run sync`
- Install into agy: `mise run install`
- Test: `mise run test`

## Layout

- `plugin/` — the agy plugin itself (`plugin.json`, `agents/`, `skills/`, `library/`, `hooks.json`, `hooks/`)
- `plugin/hooks/core.ts` — pure SUPER/Superstack state logic; `superkit.ts` is the stdin/stdout hook entry
- `plugin/mcp/` — `superkit_eval` MCP server: `kernel.ts` (vm kernel, read-only bridge, read policy), `eval.ts` (JSON-RPC stdio)
- `source/host.md` — agy-specific preset section appended to the generated preset
- `scripts/` — `sync.ts` (generator), `install.ts` (link + `read_file` and Eval allow rules)

## Gotchas

- `plugin/agents/` (one agent per entry in `AGENTS` in `scripts/sync.ts`) and `plugin/library/` are generated; edit `source/` (host.md, environment.md, models/), the `AGENTS` list or upstream omp-superkit, then rerun sync. Presets come from superkit's `renderPreset` (src/request/presets.ts), the same function superkit runs per request; calling `catalog.buildPreset` directly skips its non-Claude adaptations.
- `source/models/*.md` is supergravity's own Gemini tuning, not superkit's. Keep it limited to what Google documents for each model.
- agy agents cannot pin a model: frontmatter `model` takes tiers only, and a model ID makes agy drop the agent. Users pass `--model`.
- Use only documented agy extension points: plugin files, hooks, settings. No Antigravity language-server RPC, OAuth token reuse, or proxies (account-safety constraint).
- agy facts that differ from its docs (observed in 1.5.25): `continuationActive` stays `false` across hook-forced continuations; a `PreToolUse` hook that returns `{}` denies the tool call; agents may not list `call_mcp_tool`, `list_resources`, `read_resource` or `swarm` in `tools`.
- agy launches plugin MCP servers with cwd = the plugin directory and names them `<plugin>_<server>` (`superkit_eval`); it answers `roots/list` with the workspace and sends `antigravity.google/conversation_id` in `tools/call` `_meta`. It does not expand `$VARS` in `mcp_config.json`.
- The Eval bridge must stay read-only: write-class work goes through agy's native tools so its permission engine keeps control.
- Each real `agy` run spends account quota; run them sequentially and only when a unit test cannot answer the question.
