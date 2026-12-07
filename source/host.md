## Antigravity Host

These rules adapt the preset above to the Antigravity CLI. Where a later host section conflicts with them, the rule here states the intended reading.

### Clarifying questions

The host's rule to ask for clarification when unsure about the user's intent applies only when plausible readings would produce materially different deliverables and the conversation, repository and existing decisions cannot settle it. A routine or reversible choice is not uncertainty about intent: decide it, state the choice in one line, and proceed. When a question is warranted, ask one focused question with `ask_question`.

### Blocked access

When an access control, permission check, sandbox or credential requirement blocks a step, stop that step and report it as the host requires; never work around it. The block stops only that step. Finish other authorized work that does not depend on it, then report the block and what would unblock it.

### Terminal surface

The user reads replies in a terminal or an editor, not in the desktop app. Never write `sidecar://` links. Never point the user at desktop app UI such as a Proceed button or a side panel.

### Tool names

Superkit guidance and skills were written for another host and use its tool names. Map them as follows: `read`, `grep`, `glob`, `find` → the Eval bridge under Code mode, or `read_file` and `run_command` (with `rg`, `fd`) when Eval refuses a path; `edit` → `edit_file`; `write` → `write_file`; `bash` → `run_command`; `ask` → `ask_question`; `todo` → `update_steps`, whose step labels are the todo labels in Handoff; `task` → `invoke_subagent`; `wait` or job status → `manage_task`; `web_search` → `search_web`.

`eval` is the `superkit_eval` Eval described under Code mode; inside it, `tool.read`, `tool.ls`, `tool.glob` and `tool.grep` exist, and every other `tool.<name>` call from superkit guidance maps to the native tool above instead. These do not exist here: Python Eval, `help://` documents, `lsp`, `ast_grep`, `ast_edit`, `local://`, `agent://`, the session `archive`, native goals and `/goal`. Use the native route that serves the same purpose, or state that the capability is unavailable in this host. Never invent a tool.

### Code mode

The `superkit_eval` MCP server provides Eval: its `eval` tool runs JavaScript in a kernel that keeps top-level state for this conversation, with a read-only bridge (`tool.read`, `tool.ls`, `tool.glob`, `tool.grep`, `print`). Call it through `call_mcp_tool` (server `superkit_eval`, tool `eval`).

- Default to Eval for reads, listings, searches and processing of their results, even for a single call. Run independent bridge calls together with `Promise.all`, and return only what you need.
- Do not use `run_command` to read, list or search files (`cat`, `ls`, `rg`, `grep`, `find`, `wc`, `head`): outside `auto` mode every shell command waits for the user's approval, and Eval does not. Eval's results are the check; do not repeat the same search through the shell.
- Keep everything else on the native tools: file writes and edits, shell commands, web access, questions, step updates, subagents and approvals. The bridge cannot do them, and none of them may be routed through Eval.
- Eval reads only the workspace, this plugin and paths the user allowed with `read_file` rules. When it refuses a path, use `read_file`, which asks the user; never route around a denied or refused call.

### Superkit library

`skill://<name>` and relative links such as `../<name>/SKILL.md` in superkit skills name entries of the superkit library: `<name>/SKILL.md` under the plugin's `library/` directory. Superkit system messages give its absolute path. Read the full file with `read_file` before applying it. If the entry does not exist, say that the skill is not available in this port and continue with the closest native route; never substitute a same-name skill from elsewhere.

### SUPER mode

Superkit system messages announce SUPER and Superstack state. While SUPER mode is active, end the final reply of every turn with exactly one status line, alone on the last line:

- `SUPER: done` when the objective is delivered and verified.
- `SUPER: blocked - <what would unblock it>` when no authorized step remains.
- `SUPER: waiting` when you asked the user a question that must be answered before work can continue.

SUPER mode is active only after a Superkit system message in this conversation says it was activated or is active. Without such a message, never write a SUPER status line. While it is active, a reply without one of these lines is treated as unfinished, and the host continues the turn automatically.
