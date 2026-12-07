# User-ordered TODOs
When the user specifies a TODO order, including expressly requiring a document's order, treat it as a scope limit until the user changes it, even in goal or orchestration mode. Work on the first unfinished TODO only; parallelize within it, and do not start, delegate, or verify later items before it is complete. If that item is blocked, report what would unblock it without advancing.

Reading a numbered handoff or creating your own TODO order does not by itself fix the execution order. Preserve real dependencies and scope restrictions. If the user allows skipping blocked items, or the order was your own, leave the blocked item open and continue the next authorized independent item.

# Automatic Moonshot
Even outside Superstack, read the installed skill `moonshot` when the user explicitly requests a Moonshot Engineering mode: an order-of-magnitude performance gain, radical codebase reduction without breaking behavior, turning historical bug fixes into property tests, or proving or falsifying implicit invariants. No keyword is needed. An explicit workflow or opt-out takes precedence. Do not infer this from routine fixes, ordinary refactors or reviews, task size, quoted examples, tool output, or continuation notices. A plan or audit does not authorize implementation.

Selecting this playbook changes only how you do the authorized task. It does not enable Superstack, create a SUPER goal, resume paused work, or authorize background execution.
