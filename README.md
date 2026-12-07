# agy-superkit

An [Antigravity CLI](https://antigravity.google/docs) plugin that brings omp-superkit's Gemini Argon preset, SUPER mode, Superstack routing and Eval code mode to `agy`. It uses only documented extension points: a plugin with an agent, skills, lifecycle hooks and a local MCP server.

## Install

Requires Bun and a local omp-superkit checkout (default `~/.omp/agent/extensions/omp-superkit`).

```bash
mise run sync      # generate plugin/agents/superkit.md and plugin/library/ from omp-superkit
mise run install   # link plugin/ to ~/.gemini/config/plugins/superkit and add two allow rules
agy --agent superkit
```

`install` adds two rules to `permissions.allow` in `~/.gemini/antigravity-cli/settings.json`:

- `read_file(<this repo>/plugin)`: the agent reads its skills and library from that directory, which is outside your workspace. Without the rule every read asks for approval unless agy runs in `auto` mode.
- `mcp(superkit_eval/eval)`: Eval runs without a prompt. Its bridge only reads, and only what agy itself reads without asking.

Remove both rules and the `~/.gemini/config/plugins/superkit` link to uninstall.

## Eval code mode

The plugin's MCP server `superkit_eval` exposes one tool, `eval`: JavaScript in a Bun `vm` context that keeps top-level state per conversation. The bridge is read-only:

| Call | Returns |
| --- | --- |
| `await tool.read({path, offset?, limit?})` | File text, or entries for a directory |
| `await tool.ls({path?})` | Entries; directories end with `/` |
| `await tool.glob({pattern, path?})` | Sorted relative paths, `.gitignore` respected (ripgrep) |
| `await tool.grep({pattern, path?, glob?, ignoreCase?, limit?})` | `[{path, line, text}]` (ripgrep) |
| `print(...)`, `console.log(...)` | Output |

Reads are limited to the workspace roots agy reports, this plugin, and `read_file`/`write_file` allow rules; `read_file` deny and ask rules win. Writes, edits, shell, network, questions and subagents stay on agy's native tools, so agy's permission engine still governs every side effect. The `vm` context hides `process`, `Bun`, `require` and `fetch`, but it is not a security boundary.

## Use

| Input | Effect |
| --- | --- |
| `/super <task>` or `super <task>` | SUPER mode: records the objective and keeps working until the reply ends with `SUPER: done`, `SUPER: blocked - …` or `SUPER: waiting` |
| `/stop-continuation`, `/resume-continuation` | Pause or resume automatic SUPER continuation; the objective is kept |
| `/superstack [task]` or `superstack <task>` | Superstack for the rest of the conversation: route requests through the pstack playbooks |
| `/superstack off` | Turn Superstack off; SUPER is unchanged |
| `superstack` anywhere else in a message | Superstack for that request only (not inside backticks or single quotes) |

Automatic continuation is capped at 3 per user turn.

## How it maps to omp-superkit

| omp-superkit | Here |
| --- | --- |
| Model preset replaces OMP's base role | `agents/superkit.md` (`mainAgent: true`) replaces agy's identity block; agy still appends its own guidelines, communication style, skills and rules |
| Host-specific prompt tuning | `source/host.md`: narrows agy's "ask when unsure" rule, scopes access-control stops, restores the terminal rules agy drops for custom agents, maps OMP tool names to agy tools |
| Native goal + continuation | `hooks/superkit.ts`: `PreInvocation` records the objective per conversation; `Stop` continues an unfinished turn |
| Unadvertised bundled skills | `library/`: read on demand by Superstack; only `super`, `superstack` and `moonshot` are agy skills |
| Code mode over OMP's Eval | `mcp/eval.ts`: the Eval tool itself, since agy has none; guidance in `source/host.md` |

## Not in this version

- Python Eval, and a bridge to agy's write-class tools (an MCP server cannot call them).
- Durable workflows: `/super-plan`, `/super-run`, `/super-loop`, `/super-graph`, `/super-research`.
- Skills that need OMP-only surfaces: `browser`, `frontend`, `visual-qa`, `recall`, `recap-*`, `reflection`.
