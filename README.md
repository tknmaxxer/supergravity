<div align="center">

# supergravity

**omp-superkit's way of working, inside the Antigravity CLI.**

A plugin for [`agy`](https://antigravity.google/docs) that adds the Gemini Argon preset, SUPER mode, Superstack routing and an Eval code mode.<br>
It is built only on agy's documented extension points.

![agy plugin](https://img.shields.io/badge/agy-plugin-4285F4)
![tested on agy 1.5.25](https://img.shields.io/badge/tested%20on-agy%201.5.25-34A853)
![Bun](https://img.shields.io/badge/runtime-Bun%201.4-000000?logo=bun&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-stdio-6E56CF)

[Quick start](#quick-start) · [Commands](#commands) · [Eval code mode](#eval-code-mode) · [How it works](#how-it-works) · [Safety](#safety-and-permissions)

</div>

---

## Highlights

- **A main agent per model.** Each agent replaces agy's default identity with the preset omp-superkit renders for that model, built by superkit's own `renderPreset`. Gemini 4 Carbon, Hydrogen and Orchestrator also get model tuning drawn from Google's documentation of each model.
- **SUPER mode.** `/super <task>` records an objective and keeps the agent working across stops. It ends only on `SUPER: done`, `blocked` or `waiting`.
- **Superstack.** `superstack` routes a request through a catalog of 57 playbooks and principles. Most of them are adapted from pstack. The agent loads them on demand, so they stay out of the prompt.
- **Eval code mode.** A local MCP server runs JavaScript with a read-only bridge. One call can search, read and process many files in parallel.
- **Safe for your account.** It uses plugins, hooks, settings and a local MCP server only. It makes no language-server RPC calls, does not reuse OAuth tokens and runs no proxies.

## Quick start

Requirements: the Antigravity CLI (`agy`), [Bun](https://bun.sh) 1.4+, and [ripgrep](https://github.com/BurntSushi/ripgrep) for Eval's `glob` and `grep`.

```bash
git clone https://github.com/tknmaxxer/supergravity.git
cd supergravity
bun scripts/install.ts        # or: mise run install
agy --agent superkit
```

`install` links `plugin/` into `~/.gemini/config/plugins/superkit` and adds two allow rules. See [Safety and permissions](#safety-and-permissions) for what they grant. Run it again after moving the repository.

### Pick the agent for your model

| Model in agy | Agent | superkit preset | supergravity tuning |
| --- | --- | --- | --- |
| Gemini 4 Neon (agy's default) | `superkit` | Gemini Argon | none: superkit's Argon preset as is |
| Gemini 4 Carbon | `superkit-carbon` | Gemini Argon | trace every path before deciding; try to break the change before calling it done |
| Gemini 4 Hydrogen | `superkit-hydrogen` | Gemini Argon | act directly; stop and report when a check fails twice or a design choice is open |
| Orchestrator (Neon, Carbon or Argon planner) | `superkit-orchestrator` | Gemini Argon | planner, executor and review contract with hand-back triggers |
| Claude Opus 5.5 | `superkit-opus` | Claude Opus 5.5 | none |
| Claude Sonnet 5.5 | `superkit-sonnet` | Claude Sonnet 5.5 | none |

```bash
agy --agent superkit                                         # Gemini 4 Neon
agy --agent superkit-carbon --model gemini-4-carbon-high
agy --agent superkit-hydrogen --model gemini-4-hydrogen-medium
agy --agent superkit-orchestrator --model "Orchestrator (Neon)"
agy --agent superkit-opus --model claude-opus-5-5-high
agy --agent superkit-sonnet --model claude-sonnet-5-5-medium
```

agy agents cannot pin a model, so pass `--model` yourself for every agent except `superkit`. `agy models` lists the exact IDs.

omp-superkit itself has one Gemini preset and picks presets per request, with no agent names. The tuning sections are supergravity's addition. They come from `source/models/` and only restate what Google documents for each model: the Antigravity [model guide](https://antigravity.google/docs/models) and the model announcements.

## Commands

| Type this | What happens |
| --- | --- |
| `/super <task>` or `super <task>` | Starts SUPER mode with `<task>` as the objective for this conversation |
| `/stop-continuation` | Pauses automatic continuation and keeps the objective |
| `/resume-continuation` | Resumes automatic continuation |
| `/superstack [task]` or `superstack <task>` | Turns Superstack on for the rest of the conversation |
| `/superstack off` | Turns Superstack off and leaves SUPER unchanged |
| `superstack` anywhere else in a message | Turns Superstack on for that request only (ignored inside backticks or quotes) |

While SUPER is active, each final reply ends with one status line. A reply that lacks one is treated as unfinished, and the plugin continues the turn, up to 3 times per user message.

```text
SUPER: done
SUPER: blocked - <what would unblock it>
SUPER: waiting
```

## Eval code mode

The `superkit_eval` MCP server exposes one tool, `eval`. It runs JavaScript in a kernel that keeps its state for the conversation. The agent reaches it through agy's `call_mcp_tool`.

```js
// one call: two searches and a listing, run in parallel
const [hits, files] = await Promise.all([
  tool.grep({ pattern: "TODO|FIXME", path: "src" }),
  tool.glob({ pattern: "**/*.test.ts" }),
]);
return { todos: hits.length, tests: files.length };
```

| Bridge call | Returns |
| --- | --- |
| `tool.read({path, offset?, limit?})` | File text, or entries for a directory |
| `tool.ls({path?})` | Entries; directories end with `/` |
| `tool.glob({pattern, path?})` | Sorted relative paths, respecting `.gitignore` |
| `tool.grep({pattern, path?, glob?, ignoreCase?, limit?})` | `[{ path, line, text }]` |
| `print(...)`, `console.log(...)` | Output |

The bridge only reads. File writes, edits, shell commands, web access, questions and subagents stay on agy's native tools, so agy's permission engine still decides every side effect.

## How it works

```mermaid
flowchart TD
  U([You]) -->|prompt| PI[PreInvocation hook<br/>SUPER / Superstack state]
  PI --> AG[superkit agent<br/>model preset + agy rules]
  AG -->|read · search · process| EV[superkit_eval MCP<br/>read-only JS kernel]
  AG -->|write · edit · shell| NT[agy native tools<br/>permission engine]
  AG --> ST[Stop hook]
  ST -->|SUPER turn unfinished| AG
  ST -->|status line or cap reached| U
```

| omp-superkit | supergravity |
| --- | --- |
| `renderPreset` picks and adapts a model preset per request; it replaces OMP's base role | `sync` calls the same `renderPreset` once per agent with agy's tool set (OMP's `ask`, `todo` and `task` renamed to `ask_question`, `update_steps` and `invoke_subagent`). Each agent in `agents/` (`mainAgent: true`) replaces agy's identity block; agy still appends its guidelines, skills and rules |
| Environment blocks added for every model (User-ordered TODOs, Automatic Moonshot) | `source/environment.md`, appended to every agent |
| Host-specific prompt tuning | `source/host.md` narrows agy's "ask when unsure" rule and scopes access-control stops. It also restores the terminal rules that custom agents drop and maps OMP tool names to agy's |
| Native goal and continuation | `hooks/superkit.ts`: `PreInvocation` records the objective per conversation; `Stop` continues unfinished turns |
| Unadvertised bundled skills | `library/`, which Superstack reads on demand. Only `super`, `superstack` and `moonshot` are agy skills |
| OMP's Eval tool | `mcp/eval.ts`, since agy has no Eval of its own |

## Safety and permissions

`install` adds exactly two rules to `permissions.allow` in `~/.gemini/antigravity-cli/settings.json`:

| Rule | Why |
| --- | --- |
| `read_file(<repo>/plugin)` | The agent reads its skills and library from this directory, which is outside your workspace. Without the rule, every read asks for approval unless agy runs in `auto` mode |
| `mcp(superkit_eval/eval)` | Eval runs without a prompt. Its bridge reads only what agy itself reads without asking |

- **Read scope.** Eval reads the workspace roots agy reports, this plugin, and paths covered by your `read_file` or `write_file` allow rules. Your `read_file` deny and ask rules always win.
- **Not a sandbox.** The kernel hides `process`, `Bun`, `require` and `fetch`, but a Bun `vm` context is not a security boundary.
- **Bounded continuation.** At most 3 automatic continuations per user message. Cancelled, failed or busy turns are never continued.
- **Uninstall.** Remove the two rules and the `~/.gemini/config/plugins/superkit` link.

<details>
<summary><b>agy behaviors this plugin relies on or works around</b> (observed in 1.5.25)</summary>

- `continuationActive` stays `false` across hook-forced continuations, so the plugin counts continuations itself.
- A `PreToolUse` hook that returns `{}` denies the tool call, so this plugin registers none.
- An agent definition may not list `call_mcp_tool`, `list_resources`, `read_resource` or `swarm`. agy attaches them by itself.
- An agent's frontmatter `model` accepts only tiers such as `inherit` or `pro`. A model ID such as `claude-sonnet-5-5-low` makes agy drop the agent, and `pro` still ran the default Gemini model. That is why the model is passed with `--model`.
- Plugin MCP servers start in the plugin directory and are named `<plugin>_<server>`. agy answers `roots/list` with the workspace and sends the conversation ID in `tools/call` metadata. It does not expand `$VARS` in `mcp_config.json`.

</details>

## Project layout

```text
plugin/                  the agy plugin
├── agents/              one main agent per model (generated)
├── hooks.json           PreInvocation + Stop
├── hooks/               core.ts (pure state logic), superkit.ts (hook entry)
├── mcp/                 eval.ts (MCP stdio server), kernel.ts (vm kernel, bridge, read policy)
├── skills/              super, superstack, moonshot
└── library/             omp-superkit skills, read on demand (generated)
source/host.md           agy-specific preset section
source/environment.md    superkit's environment blocks for every model
source/models/           Gemini model tuning (Carbon, Hydrogen, Orchestrator)
scripts/                 sync.ts (generator), install.ts (link + allow rules)
tests/                   bun tests for hooks, kernel and the MCP server
```

## Development

```bash
mise run test   # bun test
mise run sync   # regenerate agents/ and library/ from an omp-superkit checkout
```

`sync` reads omp-superkit from `~/.omp/agent/extensions/omp-superkit` by default. To use another checkout, pass its path as the first argument or set `SUPERKIT_DIR`. Change `source/host.md` or upstream omp-superkit, never the generated files.

## Not yet

- Python Eval, and a write-capable bridge. An MCP server cannot call agy's tools, so writes stay native.
- The durable workflows: `/super-plan`, `/super-run`, `/super-loop`, `/super-graph`, `/super-research`.
- Skills that need OMP-only surfaces: `browser`, `frontend`, `visual-qa`, `recall`, `recap-*`, `reflection`.

## Credits

- [omp-superkit](https://github.com/dbc-hbin/omp-superkit): presets, SUPER workflows and the skill library this port is generated from.
- The Gemini Argon preset adapts [Senpi](https://github.com/code-yeongyu/senpi) (MIT) and workflow guidance from [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent).
- Superstack and many library skills adapt [pstack](https://github.com/backnotprop/pstack) by Lauren Tan (MIT). Per-skill `LICENSE.md` and `ATTRIBUTION.md` files are kept in `plugin/library/`.

This repository does not include a license of its own yet.
