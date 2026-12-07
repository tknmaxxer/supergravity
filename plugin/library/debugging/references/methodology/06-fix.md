# Phase 6 + 7 — Root Cause Confirmation & Reproduction-Locked Fix

## Phase 6 — Root Cause Confirmation

Explain the chain from the triggering input or state through the first violated invariant to the observed symptom. Name the owner and cite the relevant code and observations. A direct deterministic trace can settle the mechanism; a correlated runtime value by itself does not. If more than one explanation still fits, predict what should differ and isolate the smallest safe contrast that can distinguish them.

Use a cause-on/cause-off comparison when the chain still has a gap a contrast could resolve. The original failing run and the final passing run can supply the comparison when they isolate the causal change. Don't require a second reproduction or revert a proven fix just to produce another receipt. For intermittent behavior, a single nonfailure isn't proof; use a controlled schedule or bounded comparison if it can settle the uncertainty.

Examples of focused contrasts:

| Suspected cause | Distinguishing observation |
|---|---|
| Library ignores an endpoint override | Give the override a value distinct from the default and observe which endpoint the real client uses. |
| Caller reads before an async task completes | Control the completion signal and observe whether the read happens before it. |
| Two workers can overwrite a shared update | Control the suspected interleaving and observe the lost update at the consumer. |

Put the causal chain, evidence and remaining uncertainty in the existing journal or findings. If further evidence would not distinguish the candidates or is unavailable, report the gap. Don't prescribe an extra round without a new observation to seek.

---

## Phase 7 — TDD Fix

Reuse the owner reproduction; capture pre-fix failure, then validate the final change. Add a narrow regression only where the repository keeps tests for this behavior. Pure prose needs no phrase-pinning test. Async tests subscribe to the exact completion signal before the trigger with bounded timeout; no real sleeps or retry-to-green.

### 0. Look for the owner test first

Before writing a reproduction test, find the test that already owns this contract at the strongest boundary. Run it on the pre-fix code:

- **It already fails for this bug.** It is the red proof. Record its failure and skip step 1.
- **It passes but covers the path.** Extend it with the failing case (a table row, a fixture case) instead of adding a parallel test.
- **No owner exists.** Add a narrow reproduction test only where the repository keeps tests for this behavior; otherwise retain the captured executable reproduction and before/after outputs.

### 1. Red — the reproduction as a test where appropriate

When the repository test-authoring gate calls for a test, write one that fails specifically because of this bug. Otherwise use the exact executable scenario. Requirements:

- **Test name reads like a bug report.** `test_refinement_turn_returns_empty_content_when_anthropic_returns_401` is good. `test_bug_fix` is not.
- **Failure message clearly shows what the bug looks like.** If someone reads only the failure output, they understand what's broken.
- **Minimum infrastructure.** Don't spin up the whole server if a unit test against the right seam captures the mechanism.

Run the test. Confirm it fails. Paste the failure output into the journal:

````markdown
### Red phase (<ISO timestamp>)
Test: <path>::<name>
Command: <exact invocation>
Output:
```
<verbatim failure output>
```
Confirms: the bug is reproducible at the test-harness level, not just the manual repro.
````

### 2. Green — minimum change

Make the test pass with the **smallest change that fully fixes the observed mechanism at its owner**. Check callers or paths that share the faulty decision, not look-alikes elsewhere. If the patch could work only for the reported fixture, use the [programming check for example-only fixes](../../../programming/references/testing/README.md#check-for-example-only-fixes).

An unexpectedly broad diff calls for a scope/mechanism review, not a fixed LOC rule. Fix all of the observed mechanism without unrelated cleanup.

Signs you're over-fixing:
- Adding "just in case" null checks or try/except around other code
- Refactoring adjacent functions because "while I'm here"
- Adding new configuration options the bug didn't require
- Introducing new abstractions to "make this cleaner"

Resist all of these. Fix the bug. Note the surrounding issues for follow-up. Move on.

### 3. Refactor — ONLY AFTER GREEN

Clean up only what the fix makes obsolete. If a broken ownership boundary is itself the cause, correct it as part of the authorized fix, not as cleanup.

If the code around the fix is rough, note it in the journal as a follow-up for the user; do not expand scope here. Refactoring during a bugfix is how one-line fixes turn into hundred-line diffs nobody can review.

### 4. Regression — affected checks

On final content, use the original reproduction and the smallest checks that cover affected contracts and repository-required gates under the host policy. One run can serve as the causal contrast and regression proof when it demonstrates both. Reuse current passing evidence rather than rerunning it.

If an affected check fails, take the new failure back to Phase 6 as evidence. Determine what assumption or preserved contract it contradicts before editing again.

### 5. Close the observability gap

If diagnosis burned extra rounds *because state was invisible* — no log line told you which branch ran, what the value was, whether the fallback engaged — that invisibility is a defect adjacent to the bug, and this is the one moment where adding a log line is NOT "just in case": this session is the evidence that the line earns its place. Ship the fix WITH that line, written to the repository logging conventions — level chosen by consumer, placed at the decision point, data in fields not interpolation, through the project's designated logger. If the project deliberately does not log, respect that and skip this step.

This does not soften the artifact rule: every temporary `print` / `dbg!` / `console.log` planted *during* diagnosis stays journaled and gets scrubbed in Phase 9. The triage is the consumer test — a line whose ongoing consumer you can name is part of the fix; a line that only served today's session is an artifact.

### Update the journal

```markdown
### Green phase (<ISO timestamp>)
Fix: <file:line> — <two-line description of the change>
Test: <path>::<name> now passes
Affected checks: <invocations and outcomes>
```

---

## The red-green discipline summary

Report an uncaptured pre-fix failure as a limit on the runtime claim, not a reason to rerun the final check. Where a new or changed test is needed, apply the [programming test-proof rule](../../../programming/references/testing/README.md#after-writing-test-your-test); the original red/green evidence counts when it used the same test, inputs and assertions.