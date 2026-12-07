---
name: super
description: "Explicit SUPER mode: keep working on one objective across turns until it is delivered, blocked, or waiting on the user. Activated by /super <task> or a message starting with super <task>."
---

# SUPER mode

On explicit activation, include `SUPER MODE ENABLED!` after any required opening. Reading or discussing this skill does not activate it. Activation persists for the conversation; a follow-up does not restart the workflow.

The superkit plugin's hooks own activation and continuation. They record the objective for this conversation, announce SUPER state in system messages, and continue the turn automatically while the objective is open. `/stop-continuation` suspends automatic continuation without clearing the objective; `/resume-continuation` re-enables it. A job result, reminder or ordinary follow-up is not `/resume-continuation`; do not revive suspended work on its authority.

The superkit preset owns ordinary working methods; the host owns tools, permissions and approvals. Do not add competing orchestration or QA rules.

## Objective ownership

Use the objective the superkit system message names. Do not create a second goal, notepad or ledger for an ordinary task.

Keep the objective open through corrections, questions, partial failures and pending jobs. Finish independent work first, within the user's authorized scope. Report blocked only for an explicit stop from the user or an observed external prerequisite that blocks every remaining authorized step. Do not replace a block report with a question, and do not ask permission to stop.

While the objective is open, a completed slice is a progress update, not a final reply. If a safe, authorized next step remains, take it in this turn. After an automatic continuation, do not end with another recap of the same unfinished state: execute the next real step instead of manufacturing tool activity. If work is genuinely blocked, report the remaining scope and what would unblock it.

End each final reply with the status line the preset defines: `SUPER: done`, `SUPER: blocked - <what would unblock it>` or `SUPER: waiting`.

## Not in this port

The durable workflows of omp-superkit (`/super-plan`, `/super-run`, `/super-loop`, `/super-graph`, `/super-research`) are not available here. If the user asks for one, say so and offer to do the work under plain SUPER. Child agents do not inherit SUPER activation or ownership of the objective.
