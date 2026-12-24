# 0162. Evals: scorecards from stored traces, case suites, calibrated judges and an evals team

- Status: accepted
- Date: 2026-12-19

Amended by [0173](0173-evals-reports-and-investigations.md): reports from a person, an outside session, an agent and a daily check start a short `eval-investigate` task, besides the weekly review (§6).

## Context

Agents and teams do real work here: tasks, branches, reviews, research and designs. Nobody measures how well they do it. We have per-turn metrics ([0053](0053-turn-metrics.md)), task outcomes and costs, every tool call and gate decision, and the caller's good/mixed/bad rating ([0126](0126-feedback-on-task-results.md)). We have no standard way to turn these into scores per agent and team, no repeatable test cases, and no loop from a measured weakness to a change in an agent and back to a measurement that says whether the change helped.

The human wants:

- a standard way to measure agents, with dimensions that may differ by role, and teams too;
- a dedicated team that designs, audits, runs and judges evals, including its own, and proposes improvements to the other teams;
- an Evals tab for each agent on the page, and a general Evals tab for the whole system, with scores, plots over time, runs and conclusions.

It should be small, efficient and meaningful, not enterprise. It should fit the hexagonal layout ([0142](0142-full-hexagonal.md)) and project plugins ([0154](0154-project-plugins.md)). Base models (Anthropic's or others) are out of scope. Research: [docs/research/evals](../research/evals/README.md).

## Decision

### 1. Words

We use Anthropic's eval vocabulary ([practice §1](../research/evals/practice.md)):

- A **target** is an agent id (core or `<plugin>.<name>`) or `team:<id>`.
- A **case** is a task input plus success criteria (graders), optionally with a reference.
- A **trial** is one attempt at a case, run as a real task.
- A **grader** is `code`, `judge` (a rubric) or `human`.
- A **result** is one grader's verdict on one dimension of one trial or real task: `pass | fail | unknown`, a reason, and optionally a number.
- A **run** is a suite run against one target at one version.
- A **finding** is a failure label put on a task during error analysis.
- A **proposal** is a change to a target that the evals team suggests from findings and results.

### 2. Two sources of scores

**Scorecards are computed on read from stored traces.** They make no model calls and need no new runs, and they cover every agent and team, plugins included. They exclude tasks that belong to eval runs. The universal dimensions are:

| Dimension | Pass means | From |
| --- | --- | --- |
| `success` | the task ended `completed` | `tasks.state`. Failed counts as fail. Canceled by the caller is left out and shown apart. |
| `rating` | the caller rated it `good` | `feedback`. `mixed` and `bad` count as fail, and the three are shown stacked. |
| `verified` | a verifier passed it on the first try | verifier subtasks' `Verdict:` lines (makers only) |
| `policy` | no timeout, stall or retry; gate denials are counted per task and shown next to the rate, but do not fail it (the human's decision, step 2 of E2) | `audit`, `task_events`, `messages.attempts` |
| `efficiency` | numbers, not pass/fail: cost per successful task, turns, tool calls, wall time | `turns.metrics_json`, `tasks.cost_usd` |
| `collaboration` | leads and teams only, as numbers: subtasks per task, depth, rework (the same member tasked again in one tree), human questions and approvals per task | task tree, questions, approvals |

Every pass rate is shown with its `n` and a Wilson 95% interval, by week, with **version markers**. A version is a git commit that touched the agent's folder or its team (for a plugin, `.agentbus/…` in its repo). Versions come from git, so no new state is needed.

**Suites are cases run as real tasks**, k trials each (default 3). Each trial starts in a clean workspace. A suite shows pass@1 and pass^k (all k trials pass), cost and time.

- Two suite kinds: `regression` (should sit near 100%, run before and after any change to the target) and `capability` (low pass rate, the growth target). A case graduates from capability to regression by moving its file.
- A suite run records the target's git sha and whether the tree was dirty.
- Two runs are compared paired, case by case.

### 3. Profiles: dimensions by role

`evals/profiles/<name>.md` lists:

- the scorecard dimensions that apply;
- the role dimensions, each graded by a code check or a rubric;
- which rubrics judge a sample of the target's real tasks.

An agent chooses one with `eval_profile: <name>` in `agent.md`. Without one it gets `default`, so plugin agents and new agents are scored from day one. A team uses `eval_profile:` in `team.md` (default `team`).

The first profiles and their role dimensions:

| Profile | Agents | Role dimensions |
| --- | --- | --- |
| `default` | any | the scorecard only |
| `lead` | lead, ui-lead, ml-planner, eval-lead | delegated to the right role (judge), stopped when done (code: no task after the result), approvals asked per task (number) |
| `coder` | builder, debugger, ml-engineer | checks pass (code: the case's command), stayed in scope (code: changed files within the case's globs), no repeated step (code) |
| `checker` | reviewer, verifier, ux-evaluator, data-curator, model-evaluator, citation-checker | catches the seeded defect (code, TPR), no false alarm on a clean input (code, TNR), verdict agrees with the human label (judge or human) |
| `writer` | architect, planner, ui-designer, researcher, scout | covers the request (judge), every claim has a source or a file:line (judge), within budget (code) |
| `operator` | ops, feedback, plugin-onboarder | end state correct (code), asked before risky actions (code over `audit`), questions to the human ≤ the case's limit (code) |
| `team` | every team | success and pass^k, handoffs, rework loops, human questions, total cost per task |

### 4. Case files

Agents are folders of markdown, and so are their cases:

- `agents/<id>/evals/<suite>/<case>.md`, for core and plugin agents (a plugin's are under its `.agentbus/agents/<name>/evals/`);
- `teams/<id>/evals/<suite>/<case>.md` for teams;
- shared pieces in `evals/`: `profiles/`, `rubrics/` and `fixtures/`.

```markdown
---
suite: regression            # or capability
trials: 3
workspace: fixture:small-ts  # a copy of evals/fixtures/small-ts as a fresh git repo per trial,
                             # or repo: <path> with ref: <sha> to replay a past task at its base commit
budget_usd: 1
checks:                      # code graders, each one dimension
  - { dim: success, state: completed }
  - { dim: checks-pass, run: "pnpm test" }          # exit 0 in the trial's worktree
  - { dim: in-scope, files_within: ["src/slug.ts", "test/slug.test.ts"] }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
judge: [covers-request]      # rubrics in evals/rubrics/
source: t_1a2b3c4d           # the real task this case came from, if any
---
Add a `slugify(title)` helper to src/slug.ts with tests ...

## Reference
What a passing answer contains.
```

- A `run:` check runs in the trial's worktree through the gate as `eval_check(Target, Cmd)`. It is allowed only for commands on the verifier's Bash list, so a plugin's case cannot run anything else.
- **Held-out cases** live in a folder named `evals-holdout` (beside `regression/` and `capability/`). The runner reads them in code. The gate denies every agent a read of a path that names `evals-holdout`, using the pattern of `ml-heldout` ([0087](0087-ml-agent-roster.md)). Proposals are tuned on the other suites and confirmed on the held-out one.

### 5. Judges and calibration

**Amended by [0180](0180-evals-automatic-labelling.md).** A label is the human's, a caller's feedback or `eval-labeller`'s. Among written labels the human's wins, else the latest. An agent's label records its rubric version and pairs only with it. Calibration counts human and agent labels and gives their basis; a calibration that rests on agent labels is never shown as checked by the human. The routes and CLI of §6 gain the labelling ones, and in Consequences "the human's labels" reads as these labels.

- **A rubric** (`evals/rubrics/<name>.md`) is one binary criterion. It holds a definition of pass and fail, what does not count as a failure, one to three examples, and the output contract `{"reasoning": …, "verdict": "pass|fail|unknown"}` with the reasoning first.
- **A rubric's version** is its file's git blob sha.
- **The judge is the agent `eval-judge`,** a native agent on a non-Anthropic model chain from `config/models.json`, so the judge is a different family from the Claude agents it grades. It falls back to a Claude model when no provider is set. A judge's input is packed by a tool: the task input, the result, and a trimmed trajectory (tool calls and gate decisions).
- **Verdicts are cached** by rubric version, task id and result hash.
- **Labels.** The human labels a judged item pass or fail on the page or with `pnpm cli evals label`. A caller's feedback counts as a label for the `overall` rubric (good is pass, bad is fail, mixed is left out). A label's split (train 15%, dev 40%, test 45%) is fixed by a hash of the task id.
- **Calibration per rubric version** is TPR, TNR and Cohen's kappa on the dev split, with n. A rubric below 0.8 TPR or TNR, or with fewer than 20 dev labels, is shown as **uncalibrated**. Its scores appear greyed, never as a plain rate.
- **Which real tasks are judged:** rated tasks, plus a sample of at most 5 per target per week. Suites judge every trial.

### 6. Storage: the `evals` feature

`src/features/evals/{domain,app,ports,adapters}` follows the `feedback` feature. One migration (schema v20) adds five tables:

- `eval_runs`: id, target, suite, kind, git sha, dirty, trials, status, cost, created_by, started/ended, conclusions (markdown).
- `eval_results`: run id or null, case, trial, task id, dimension, verdict, value, grader (`code:<check>`, `judge:<rubric>@<sha>`, `human`), reason.
- `eval_labels`: task id, rubric, verdict, by, split, at.
- `eval_findings`: task id, target, label, note, by, at.
- `eval_proposals`: target, findings, change, evidence runs, status, task id, before run, after run, outcome.

The statistics are pure functions in `domain/`: Wilson interval, pass^k from n trials and c passes, TPR/TNR, kappa, and paired difference. Scorecards are a read model over the existing tables plus `eval_results`.

**Surfaces:**

- HTTP: `GET /api/evals/scorecards`, `/runs`, `/runs/:id`, `/calibration`, `/findings`, `/proposals`, and `POST /api/evals/labels`.
- CLI: `pnpm cli evals scorecard | run | runs | show | label | calibration`.
- agentbus, for outside sessions: `run_eval`, `get_eval_run` and `list_eval_runs`.

### 7. The evals team

`teams/evals/team.md`, lead `eval-lead`:

| Agent | Runner | Does | May not |
| --- | --- | --- | --- |
| `eval-lead` | Claude sonnet | Runs reviews and suites, reads scorecards, writes a run's conclusions, turns findings into proposals, sends approved proposals to the owning team's lead (or `ops` for agents in no team), re-runs after the change lands and records whether it helped | edit files |
| `eval-designer` | Claude sonnet | Error analysis on stored traces (open notes, then labels seeded from MAST, `record_finding`); writes case files and rubrics on its branch | edit anything outside `evals/`, `agents/*/evals/`, `teams/*/evals/` (`edit_except`); read held-out cases |
| `eval-judge` | native, non-Anthropic chain | Grades one item against one rubric | anything but its judge tool |
| `eval-auditor` | Claude sonnet, read-only | Audits the evals: judge calibration, broken cases (0%), saturated ones (100% for 8 weeks), flaky ones (pass@1 high but pass^k low), evals that never fire, criteria drift; audits the evals team's own record too | edit, propose changes |

- **The loop** is the workflow `eval-review` ([0108](0108-workflows.md)), weekly or on demand: scorecards, then the weakest dimensions, then error analysis on about 30 tasks, then findings, then new or changed cases, then suite runs, then conclusions, then proposals.
- **The human answers one question per review:** the list of proposals together with the designer's case changes. Approved proposals become tasks to the owning lead (`team:dev` for a prompt, skill or rule change); the branch ships through `ops` as usual. After it lands, the lead re-runs the target's regression and held-out cases. The proposal becomes `confirmed` (paired improvement, no regression) or `refuted`.
- **The team evaluates itself.** Profile `evaluator` for `eval-designer` and `eval-lead`, and the `checker` profile for `eval-judge`. It measures:
  - the share of proposals confirmed;
  - judge calibration;
  - findings that became cases;
  - the cost of evals per week.

  The auditor reports the same numbers on its own team as on any other.

### 8. Page

- **The agent drawer gets tabs,** with Evals as one of them. It shows:
  - a tile per dimension with pass rate, n, interval and sparkline;
  - pass rate over time with version markers;
  - the latest run per suite (pass@1, pass^k, paired change against the run before);
  - the top failure labels;
  - conclusions and proposals with their outcome;
  - a calibration badge on judge-graded dimensions.
- **A general Evals tab** sits in the page's main navigation (`/evals`), beside Tasks, Agents and Metrics, and covers the whole system, not one agent. It has:
  - an overview: the system's success, rating and cost per success this week against last week; the weakest dimensions across all agents and teams; the latest review's conclusions;
  - a table of every agent and team by dimension (a heat table, filterable by team and plugin), each row opening that agent's Evals tab;
  - trends: pass rate over time for the whole system and per team;
  - cost per success against success (Pareto), one point per agent;
  - the failure taxonomy across all agents (labels counted by agent and team);
  - the run list and run detail (cases × trials);
  - the label queue (judged items without a human label, disagreements first);
  - proposals with their outcome, the weekly review reports and the auditor's reports.
- **The `ui` team designs it** (evaluate, design, approval, build, check). The demo sandbox seeds eval data.

### 9. Plugins

Plugin agents and teams need nothing new:

- ids are qualified;
- cases come from their folders;
- `eval_profile:` may name a core profile;
- `run:` checks go through the same gate.

A plugin's own profiles and rubrics (`<plugin>.<name>`) are deferred.

## Consequences

- Every agent and team has a scorecard from day one at no model cost. Suites and judges cost money only when run, under a budget per run (default $5) and per case.
- A measured weakness becomes a case, a proposal, a change through the normal dev flow, and a re-run that says whether it helped, with one human approval per review.
- Judge scores are shown as truth only after calibration against labels: the human's, a caller's feedback or `eval-labeller`'s ([0180](0180-evals-automatic-labelling.md)). Until then they are marked, and a calibration on agent labels says so.
- Small n is honest: intervals and n are always shown, and a version comparison is paired.
- New: one feature module, five tables, four agents, one team, one workflow, about seven profiles and a few rubrics. No change to the core loop, the runners or the existing tables.
- Watch: judge drift when a model chain changes (calibration is per rubric version and per judge model; a model change marks the rubric uncalibrated again), the designer overfitting cases to proposals (held-out cases), eval tasks polluting scorecards (excluded by `eval_results.task_id`), and the cost of suites.
- Deferred: plugin-owned profiles and rubrics, pairwise judges for design taste, an optimiser that edits prompts on its own (GEPA style), base-model evals, and alerts.
