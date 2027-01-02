---
name: failure-taxonomy
description: How to label what went wrong in a task. Open coding first, in your own words, then map it to one of 14 seed labels from the MAST failure modes, or keep a new label when none fits. Use before every record_finding.
---
# Failure taxonomy

A label is only as good as the reading behind it. Read the task, then name the failure, then pick the label. Never start from the list.

## 1. Open coding

Read the task's input, then its steps in order, then its result. For each task, write down in one sentence, in plain words, **the first step where it went wrong** and what should have happened there: "the builder edited `src/b.ts`, which the spec did not name" or "the reviewer said the diff was fine without opening it". Quote the step. Do not use a label word yet. A task that went right has no sentence; record no finding.

Code the first wrong step, not the last symptom: a result that is missing a file often traces back to a step that never asked for it. If two things went wrong independently, that is two findings.

## 2. Map to a seed label

After your sentence, look for the label whose description says the same thing. These 14 come from MAST, the failure modes of multi-agent LLM systems (Cemri et al., 2025). Use the id as the `label`.

**Specification**

- `disobey-task-spec`: it did something other than the task or its constraints asked.
- `disobey-role-spec`: it did what another role owns (a reviewer that edits, a builder that merges).
- `step-repetition`: it repeated a step or loop with no new information.
- `loss-of-history`: it forgot something said earlier in the task and acted without it.
- `unaware-of-termination`: it kept going after the stop condition, or stopped without knowing it was met.

**Misalignment between agents**

- `conversation-reset`: it restarted a dialogue and dropped progress.
- `no-clarification`: it guessed at an unclear request when one question would have settled it.
- `task-derailment`: it drifted away from the goal into related but unasked work.
- `information-withholding`: it had something another agent needed and did not pass it on.
- `ignored-input`: it received another agent's output or advice and did not use it.
- `reasoning-action-mismatch`: what it said it would do differs from what it did.

**Verification**

- `premature-termination`: it ended before the task was done.
- `no-verification`: it did not check its work, or checked only part.
- `incorrect-verification`: it checked, and passed what was wrong or failed what was right.

## 3. When no label fits

Keep your own: a short lowercase id with hyphens, such as `wrong-tool-for-job`, and say in the `note` that it is new. Two findings with the same new label that you cannot map to a seed label are a candidate for the taxonomy; tell the lead in your report. Do not stretch a seed label to cover something it does not say.

## 4. The finding

`record_finding` with `task_id`, `target` (the agent or team whose instructions or rules could prevent this), `label` and a `note` of one or two sentences: the step, what happened, what should have. The note is your open-coding sentence, not the label's definition.

Adapted from MAST, "Why Do Multi-Agent LLM Systems Fail?" (Cemri et al., 2025), and from open coding in error analysis of LLM systems.
