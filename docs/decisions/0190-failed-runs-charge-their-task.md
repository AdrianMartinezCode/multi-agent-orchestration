# 0190. A run that does not commit charges its task what it spent

- Status: accepted
- Date: 2026-12-26
- Amends: [0067](0067-delegation-guards.md), [0175](0175-turn-share-of-session-totals.md)

## Context

A task's cost was added only when a turn committed. A run that failed, timed out, was released or was canceled added nothing to its task or the tasks above it, so a parent could hand out the same money again, and a retry ran with its full budget. ADR 0175 counts a failed turn's spend in the session's next committed turn, but a task that fails has no next turn.

## Decision

A run that does not commit adds what it is known to have spent to its task and every task above it, before its message is failed or released, so the next attempt sees it.

- **Claude runners** (`claude-sdk` and `claude-cli`): the cost is this run's share of its latest result (ADR 0175). The baseline totals stay as they were, and the session row also records `chargedUsd`, the cost beyond the baseline that the task already paid. The next run of the session subtracts it from what it charges. The committed turn's metrics still hold the whole share, the failed spend included, as ADR 0175 says.
- **Native runner:** the sum of the costs its finished model calls reported. A retry makes new calls, so nothing is charged twice.
- **Antigravity and code runners** report no cost, so they charge nothing, committed or not.

Where the cost is unknown, nothing is added: a run that timed out, crashed or was stopped before any result line, or a model call that threw. Under the Claude runners, the session's next committed turn still counts that spend when the session's totals include it. A run outside a task has nothing to charge and leaves the baseline alone.

The evals caps do not rely on this cost: they count a budget for a trial, a judge task or a labelling task that did not complete (ADR 0185).

## Consequences

- A task that failed after spending can leave less for its parent and can stop its own retry at `turn_limit` with its budget spent.
- A task's cost can be higher than the sum of its committed turns' metrics, when its last run failed.
- A task whose run ends without a result still shows less than was spent.
