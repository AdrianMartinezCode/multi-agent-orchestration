# 0167. Evals: held-out cases live outside every checkout

- Status: accepted
- Date: 2026-12-19

## Context

[ADR 0162](0162-evals.md) §4 kept held-out cases in a folder named `evals-holdout`, beside `regression/` and `capability/` under `agents/<id>/evals/`. The gate hid them by name: a read, search or command that names `evals-holdout` is denied, the way `ml-heldout` is kept ([ADR 0087](0087-ml-agent-roster.md)).

A name deny fails when the search does not name the folder. `Grep(path="agents")` names no `evals-holdout` and still reaches the held-out files, and the agents' worktrees hold a copy of them. The held-out suite exists so a proposal tuned on the other suites can be confirmed on cases the agent never saw; a path to them defeats that.

## Decision

Amends 0162 §4. Nothing else in 0162 changes.

- **Held-out cases live at `<data>/evals-holdout/<target>/<case>.md`**, in the server's `data/` folder, outside every agent worktree and every checkout. `<target>` is the id verbatim (`scout`, `team:evals`, `acme.helper`). The case file format is unchanged; the suite folder check is skipped for them, since the folder is the target.
- **The runner reads them there** (`loadHoldout` in `src/features/evals/adapters/holdout.ts`, merged with the repo's cases by the evals service). No agent reads them.
- **The loader refuses an `evals-holdout` folder inside `agents/<id>/evals/` or `teams/<id>/evals/`**, core or plugin, as a load error: `held-out cases live in <data>/evals-holdout/<target>/, outside the repo; not loaded`. Its cases are not loaded, so a case committed there by mistake is never run as held-out and is reported.
- **The name deny `eval_holdout/1` stays as the second layer**, and now also denies a read, `Grep` or `Glob` rooted at the server data folder, or at a glob below it (`<data>/**`). `data/` is the parent of the agents' worktrees, so a search of it names no `evals-holdout` and still reaches the cases. A workspace's own `data` folder, and the other folders under `data/` (`worktrees`, `evals/workspaces`), stay readable.

## Consequences

- A search over `agents/` or `teams/` cannot reach held-out cases, because they are not there. Moving the cases is one `mv` from `agents/<id>/evals/evals-holdout/` to `<data>/evals-holdout/<id>/`; there were none in the repo when this was decided.
- Held-out cases are not versioned with the repo. They are the human's to back up; the data folder is git-ignored.
- A server with no `<data>/evals-holdout/` runs no held-out suite, and says so as it does for a missing suite.
- An agent that must look inside the data folder as a whole (a search of `data/`) is denied; it can still search any subfolder that is not the data folder itself.
