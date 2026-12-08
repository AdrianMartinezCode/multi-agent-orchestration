# 0076. A task's run stops at a soft budget, then gets the rest to finish

- Status: accepted
- Date: 2026-12-08

## Context

A task's Claude run gets `maxBudgetUsd` set to what the task has left ([0067](0067-delegation-guards.md), [0068](0068-agent-sdk-runner.md)). When it is reached the SDK stops the run and the task fails, so a research run that had gathered most of its findings returned nothing. The agent could not pace itself either: nothing told it the budget or how much was spent. The research method ([0074](0074-agent-knowledge-researcher-method.md)) asked it to stop at two-thirds of a budget it could not see.

The SDK has an alpha `taskBudget` option that shows the model its remaining tokens, but it counts tokens, not dollars, and needs a beta header.

## Decision

- **The first message of a task's run states its budget**: `[runtime] This task has $X left to spend…`.
- **The run's `maxBudgetUsd` is 80% of what is left** (`WRAP_UP_SHARE` = 0.2 held back).
- **When that soft limit stops the run**, the runner resumes the same session once with the remaining 20% and a runtime message: start no new work, finish now with what you have, say what is missing. Its result is the turn's result. If the wrap-up also runs out, the turn fails as before.
- The research method tells the lead to size its plan to the stated budget and, on the wrap-up message, to write the report from the findings it has.

## Consequences

- A task that runs out of budget usually returns a partial result instead of nothing.
- A run uses at most its budget, as before; the last 20% is spent only on finishing.
- Native agents and turns outside a task are unchanged.
