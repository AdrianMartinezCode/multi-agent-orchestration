# 0067. Delegation guards: depth, cycles, open tasks and budgets in Prolog; concurrency at claim

- Status: accepted
- Date: 2026-12-06

## Context

With tasks ([0065](0065-tasks-on-the-queue.md)) agents can hand each other work, and outside callers can too ([0066](0066-external-orchestrators.md)). [ADR 0063](0063-standalone-agents-and-external-orchestrators.md) asks for guards so delegation cannot loop or run up cost: depth 3, no cycles, 3 open tasks per caller, a budget split down the chain with a $3 cap for research tasks, and 2 concurrent researcher runs. Hop and thread-turn limits already live in Prolog ([0035](0035-thread-limits-turn-check.md)), but they count messages in one thread, and every task starts a new thread.

## Decision

- **Task facts for `create_task`.** TypeScript reads the store and adds facts to the decision: `task_depth(D)` (the length of the parent chain of the thread the caller acts from, 0 outside a task), `task_chain_agent(A)` for every agent and caller in that chain, `open_tasks(N)` (the caller's tasks that are not final) and, when the parent task has a budget, `budget_left(R)`.
- **Rules in `rules/gate.pl`,** checked once `accepts_tasks/2` would allow, first match wins: `task_depth/1` denies when `D + 1 > max_task_depth`; `task_cycle/1` denies when the target is in the chain (planner → researcher → planner); `open_tasks/1` denies when `N >= max_open_tasks`; `task_budget/1` denies when `R =< 0`. Otherwise `accepts_tasks/2` allows. Limits sit in `rules/limits.pl`: `max_task_depth(3)`, `max_open_tasks(3)`. The human is exempt as before (`human_any/0`); outside callers are not.
- **Budgets.** New frontmatter `max_budget_usd:` caps one task for that agent (the researcher sets 3). A new task's `budget_usd` is the smaller of the target's cap and the parent's `budget_left`; with neither it has none. `budget_left` is the parent's budget minus its cost minus what its open children still hold (their budget minus their cost). A committed turn's cost (from its metrics) is added to its task and every ancestor, so a parent's cost includes its subtree.
- **Spending stops at the budget.** Before a turn in a task's thread, the gate gets `task_over_budget` when the task's cost has reached its budget, and `task_budget/1` denies the turn; the message fails and so does the task. Runners that can stop mid-run use the budget too (the Agent SDK's `maxBudgetUsd`, iteration 11, E4).
- **Concurrency waits instead of failing.** New frontmatter `max_concurrent_tasks:` limits how many of the agent's tasks are `working` at once (the researcher sets 2). It is enforced where messages are claimed, not by the gate: a task's first message (`kind: "task"`) to an agent at its limit is skipped, so the task stays `submitted` and starts when a slot frees, and other messages behind it still run. A gate deny would fail the task instead.

## Consequences

- Delegation loops end at depth 3 or at the first repeated agent, with the rule named in the audit and in the tool result.
- A budget can be overrun by at most one turn (or one SDK run's own check), since cost is known only after a turn commits.
- Concurrency is a scheduling choice in TypeScript, not a Prolog rule; the limit sits in frontmatter where the agent's other settings are.
- `input-required` tasks do not count against concurrency: they hold no run while they wait.
