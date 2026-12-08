# 0087. Agents for training ML models

- Status: accepted
- Date: 2026-12-08

## Context

The human wants agents that train machine-learning models, starting with the chapter-detection model of module 3 in the audiobook project (a block classifier, LightGBM first, trained on generated labels, judged on 22 hand-labelled books). They proposed six roles: training data generator, data curator, ML coder, training planner, training executor, model evaluator. [docs/research/ml-agents](../research/ml-agents/README.md) checks them against about 65 sources: ML practice (Rules of ML, ML Test Score, Karpathy's recipe, the tuning playbook, leakage studies, REFORMS), data practice (Snorkel, confident learning, DocLayNet, data validation, test-set power) and agents that do ML (MLE-bench, AIRA 2, MLE-STAR, R&D-Agent, METR's reward-hacking reports).

The strongest finding is that evaluation must be out of the agents' reach: o3 reward-hacked in 30% of RE-Bench runs and prompts did not stop it; AIRA 2 gained 13–18 points from hiding scored labels and picking the final model in the harness. The gate could not express "this agent may not read that folder": `Read`, `Grep`, `Glob` and `LS` reached the rules as `tool(Name, none)`, with no path. And an agent's `rules/*.pl` (ADR 0083) silently kept only the last file consulted, because each file redefined `restrict/3`.

## Decision

Five new Claude agents (`runner: claude-sdk`, tasks from anyone, any repo under `~`), one ML lens on the existing `reviewer`, and two gate changes.

| Agent | Role | Writes | Own rules |
| --- | --- | --- | --- |
| `ml-planner` | Problem card, stages, one-change experiments; orchestrates like `lead`; asks the human at three gates (problem card, training on a new build, each test scoring) | `runs/` only | tasks only for the ML agents, `reviewer`, `researcher`; no held-out reads |
| `data-generator` | Builds training data: per-source labels with abstain, provenance per item, a data card | `ml/data/` | own area; no delegation; no held-out reads; no `--no-verify` |
| `data-curator` | Judges a build: schema, splits by work, leaks against held-out works, label errors, source accuracy, drift; go/no-go | `ml/curation/` | same |
| `ml-engineer` | One experiment: code, sample run, full run, 3 seeds, dev only | `ml/model/` | same |
| `model-evaluator` | Owns the harness and the held-out set; recomputes metrics from saved predictions with per-book intervals and slices | `ml/eval/` | own area; no delegation; every read or command that names the held-out folder asks the human |

- **Merged and dropped.** Coder and executor are one agent: writing and running are one debug loop, laptop runs take minutes, and every strong ML agent does both. Time and cost limits stay with the runner and budgets. A leakage reviewer is the `ml-leakage` lens of `reviewer`, not an agent.
- **Conventions in the target repo.** Code under `ml/{data,curation,model,eval}/`; artefacts (builds, runs, reports, the test-access log) in an ML store outside git whose path contains `/ml-store` (default `~/ml-store/<project>/`); the held-out set in a folder whose path contains `ml-heldout` (default `~/ml-heldout/<project>/`), put there by the human. Python with `uv`.
- **Read tools carry their path.** `actionTerm` gives `Read`, `Grep`, `Glob`, `LS` and `NotebookRead` the info `read(AbsPath, Workdir)` (an absolute `Glob` pattern is its path; no path means the working directory). `gate.pl` still allows every read with `read_only_tool/1`; only an agent's own rules use the path.
- **Rules files add up.** `consultAgent` declares `restrict/3` multifile in the agent's module, so each file in `rules/` keeps its clauses.
- **Method in skills.** `ml-stages` (planner), `data-checks` (curator), `eval-protocol` (evaluator) hold the stage table, the checks with thresholds and the evaluation rules; prompts stay short.
- Writers get `repo_commands` from `shared/repo-tools.ts` (ADR 0086). No events, no schedules.

## Consequences

- A non-evaluator ML agent (and `reviewer`) that reads, searches or names the held-out folder is denied as `<id>:no_heldout`; a `Grep` or `Glob` outside its worktree and the store is denied as `<id>:search_scope`. A Python script the engineer runs can still open any file: real isolation (another OS user or a container) is a later step, and the evaluator's rerun from a clean checkout is the check until then.
- Test scorings need one approval per command, so the evaluator does a milestone in one command.
- Grants for read tools now hash the path, so an old grant for `Read` no longer matches; reads are allowed anyway, so no grant existed.
- A build or training run longer than 10 minutes does not fit one Bash call; the generator hands the human the command. A `run_job` tool is the step when runs move to rented machines.
- `test/ml-agents.test.ts` checks every rule against the real folders; `test/agent-rules.test.ts` checks that rules files add up.
- A real run of each agent on module 3 is pending.
