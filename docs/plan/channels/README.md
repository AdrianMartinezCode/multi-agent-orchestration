# Plan: channels

What it is: [ADR 0228](../../decisions/0228-channels.md). Exact rules: [semantics.md](semantics.md), which wins where the two differ.

## How an epic runs

The orchestrator is the outside Claude session that wrote this plan. It writes the spec of each epic, gives it to a team through agentbus, checks the branch from the code and not from the report, runs the full `pnpm check`, and merges. Work branch: `claude/channels`.

- No test is weakened, skipped or deleted to get green.
- The standards win. If one does not fit, stop and ask.
- Until C5 no agent's text mentions channels, and the tool is offered to nobody, so every epic can be merged alone.
- The live server is updated only after a sandbox run has worked.

## Epics

| # | Epic | Spec | State |
|---|---|---|---|
| C0 | Rules, independent review, ADR | [semantics.md](semantics.md) | Done |
| C1 | Domain and store | [c1-store.md](c1-store.md) | Built: store, rules and use cases; nothing calls them yet |
| C2 | The tool, gate rules, `channel:` in `agent.md` and `team.md`, subagents kept out | [c2-tool.md](c2-tool.md) | First half built: `channel:`, the tool and the gate; taint inside a turn and subagents are left |
| C3 | Delivery at each step | [c3-delivery.md](c3-delivery.md) | |
| C4 | `channel` on workflow shapes and runs | [c4-workflows.md](c4-workflows.md) | |
| C5 | Prompts and a shared skill | | |
| C6 | The page and the CLI | | |
| C7 | Real runs, comparison of turns and cost, guides, live update | | |

C1 is first. C2 needs C1, C3 needs C2, C5 needs C3. A first sandbox run with real models, which compares turns and cost, comes right after C5 and before the rest. C4 needs C1, and C6 needs only C1.

**Before each merge with a migration:** read the highest version on `main` again, and the open branches of the other sessions. A migration at or below a database's version is skipped without an error. On 2027-01-02 weekly judging took 33 and channels 34.

**The folder move (infrastructure E12):** `agents/`, `teams/`, `shared/`, `rules/`, `config/`, `templates/`, `evals/` and `user/` go under `agentbus/`. C5 starts only after it is on `main`, and every brief from then on names the new paths.
