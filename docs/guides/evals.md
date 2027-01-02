# Evals: scorecards, profiles, cases and runs

An eval says how well an agent or a team does its work. The project has five parts:

- **Scorecards**, computed when you ask from what the system already stored, with no new runs and no model calls.
- **Case suites**, run as real tasks with k trials each and graded by code checks.
- **Judges**, which grade what code cannot (does the answer cover the request?) against a written rubric, in suite runs and on a weekly sample of real tasks.
- **Labels and calibration**, your verdicts on judged tasks, which say how far each judge can be trusted.
- **The evals team**, which reads all of the above each week, turns failures into cases and brings you one batch of proposals (see [Evals team](#evals-team)).

Design: [ADR 0162](../decisions/0162-evals.md), amended by [ADR 0163](../decisions/0163-evals-policy-and-run-access.md), [ADR 0168](../decisions/0168-evals-first-review-fixes.md), [ADR 0173](../decisions/0173-evals-reports-and-investigations.md) and [ADR 0202](../decisions/0202-a-verdict-counts-for-the-work-it-checked.md); research: [docs/research/evals](../research/evals/README.md).

## Targets

A target is an agent id (`builder`, or `<plugin>.<name>` for a plugin agent) or `team:<id>`. A team's scorecard counts the trees of tasks it ran: the root task and all the tasks below it.

## What a scorecard shows

Each pass rate comes with its `n` (how many tasks it was judged on) and a Wilson 95% interval, so `success 41/52 79% [66-88%]` means 41 of 52 passed, and the true rate is between 66% and 88% with 95% confidence. Few tasks give a wide interval; read it before reading the percentage. A scorecard has the whole range, one line per UTC week (the week starts on Monday), and the versions.

| Dimension | Pass means | Notes |
| --- | --- | --- |
| `success` | the task ended `completed` | `failed` counts as a fail. Tasks the caller canceled are left out of the rate and shown apart as `canceled N`. |
| `rating` | the caller rated it `good` | `mixed` and `bad` count as fails; the three are counted separately. Needs [feedback](feedback.md). Only explicit ratings count. A task whose only rating was read from the human's reaction is left out of the rate and shown beside it as `auto +N (g/m/b)`, where N is the number of such tasks (`rating.auto` in the JSON, with `good`, `mixed` and `bad`). A task with both counts as explicit. |
| `verified` | a verifier or reviewer passed this task's own work on the first try | From the `Verdict` line of the checker's task: `pass` means nothing has to be fixed before merging, and an older `N findings` line passes only when it says plainly that none blocks and asks for no work ([ADR 0212](../decisions/0212-non-blocking-findings-are-a-pass.md)). A checker under the same parent counts for one task: the latest one whose branch its input names, else the one just before it. A checker that names only another task's branch counts for nobody. A batch of pieces checked together counts once, on the last. Rework does not count. Unknown verdicts and unfinished checkers are not counted ([ADR 0202](../decisions/0202-a-verdict-counts-for-the-work-it-checked.md)). Teams have none. |
| `policy` | no timeout, stall or retry | Gate denials do **not** fail it ([ADR 0163](../decisions/0163-evals-policy-and-run-access.md)): they are shown as a number, **denials per task**, beside the rate. A denial means the gate did its job. |
| `efficiency` | numbers, not pass or fail | Cost per successful task, turns, tool calls, median wall time. |
| `collaboration` | numbers, for leads and teams | Subtasks per task, depth, rework, questions and approvals per task. |

A **version** is a git commit that touched the folder of the target: `agentbus/agents/<id>/` for an agent, `agentbus/teams/<id>/` for a team, and the plugin's own repo for a plugin agent. It is shown as `sha7 date subject`, newest first, so you can see whether the rate moved after a change. Outside a git repo there are none.

Tasks that belong to eval runs, and the tasks below them, are left out of every scorecard, including trials still running.

## Profiles

A profile is a file `agentbus/evals/profiles/<name>.md` that says which of the dimensions above a target's scorecard shows, plus the role dimensions and the rubrics the judges grade (see [Rubrics](#rubrics)):

```markdown
---
name: coder
description: An agent that changes code.
scorecard: [success, rating, verified, policy, efficiency]
dimensions: []
rubrics: []
---
Text for people.
```

`name` must equal the file name. This repo has `default`, `coder`, `checker`, `lead`, `writer`, `operator` and `team`.

An agent picks its profile with `eval_profile: <name>` in `agent.md`; without it, it gets `default`. A team uses the same key in `team.md` and defaults to `team`. A plugin's agent is scored by the core profiles. A name that matches no file is reported as an error and the target has no scorecard until it is fixed. A broken profile file is reported too, and does not hide the others.

## Cases

A case is a task input with success checks (ADR 0162 §4). It is a markdown file at `agentbus/agents/<id>/evals/<suite>/<case>.md`, or `agentbus/teams/<id>/evals/<suite>/<case>.md`, or the same under a plugin's `.agentbus/agents/` or `.agentbus/teams/`. `<suite>` is `regression` (should pass nearly always) or `capability` (the growth target); held-out cases live elsewhere, below. The frontmatter has `suite`, `trials` (default 3), `workspace` (`fixture:<name>`, a copy of `agentbus/evals/fixtures/<name>/`, or `{ repo: <path>, ref: <sha> }`), `budget_usd`, `checks`, `judge` (rubric names a judge grades after the trial, see [Judging](#judging)) and `source` (the task it came from). Each check names one `dim` and one grader: `state`, `run`, `files_within`, `no_denials`, `max_questions`, `max_cost_usd`, `max_turns` or `result_matches`. The body is the task input; an optional `## Reference` section says what a passing answer holds. The examples are `agentbus/agents/builder/evals/regression/add-slugify.md` and `agentbus/agents/reviewer/evals/regression/seeded-off-by-one.md`, over the fixture `agentbus/evals/fixtures/small-ts/`. The onboarding team has two more, over the fixture `agentbus/evals/fixtures/text-to-audio/` (an MCP server with six tools in its README and a development-only history): `agentbus/agents/advocate/evals/regression/product-gaps.md` and `agentbus/agents/onboard-researcher/evals/regression/product-operations.md` ([ADR 0170](../decisions/0170-onboarding-sees-product-operations.md)). The bug-hunt team has `agentbus/teams/bughunt/evals/regression/stockroom.md` (a fixture with three planted bugs) and `roman-numerals.md` (the clean control, over `agentbus/evals/fixtures/roman-numerals/`); run both with `pnpm cli evals run team:bughunt --budget 16`, since the default $5 run cap is below one case's $8 and a trial is cut off after 30 minutes.

A case that does not parse is a load error naming the file and the field (`loadCases` in `src/features/evals/adapters/out/fs/cases.ts`); the other cases still load. Running them is below.

**Held-out cases** live outside every checkout, at `<data>/evals-holdout/<target>/<case>.md` (`<target>` is the id verbatim: `scout`, `team:evals`, `acme.helper`), so a search of `agentbus/agents/` cannot reach them (ADR 0167). The runner reads them there. An `evals-holdout` folder under `agentbus/agents/<id>/evals/` or `agentbus/teams/<id>/evals/` is a load error and its cases are not loaded. The gate also denies every agent a read, search or command that names the folder, or a search of the data folder (`eval_holdout/1`, an invariant deny). Tune a change on the other suites and confirm it on `--suite holdout`. An outside session cannot run them.

**Fixtures.** `workspace: fixture:<name>` copies `agentbus/evals/fixtures/<name>/` into a fresh git repo for each trial. The one fixture is `small-ts`: a tiny TypeScript package (`src/words.ts`, tests in `test/`) with no dependencies, whose `pnpm test` is what the `checks-pass` check of `add-slugify` runs. Its `pnpm test` runs `node --test`, so a fixture needs no install step and a trial starts at once.

**Where the cases of a target live.** Agents: `agentbus/agents/<id>/evals/<suite>/`; teams: `agentbus/teams/<id>/evals/<suite>/`; plugins: under their own `.agentbus/`. The same layout is in [Adding an agent](adding-an-agent.md) and [Teams](teams.md).

## Running suites

A run plays a target's cases as real tasks: `k` trials each, every trial in a fresh git repo under `data/evals/workspaces/<run>/`, asked as `requested_by: evals:<run>`. Core's cases and each registered plugin's are read on every run, so a plugin agent's cases belong to `<plugin>.<name>`. The tasks are carried out by the server, so `pnpm cli serve` must be running on the same database.

```bash
pnpm cli evals run <target> [--suite regression|capability|holdout] [--trials <k>] [--budget <usd>]
pnpm cli evals runs [<target>] [--json]
pnpm cli evals show <run_id> [--json]
```

- `run` prints the run id at once, then waits for the grades and exits 1 if the run itself failed. Without `--suite` it runs `regression`; `--trials` replaces each case's own count; `--budget` caps the whole run (default $5, trials after that are skipped and shown as such). A trial whose task did not complete (failed, canceled or timed out) counts against that cap with its whole budget, or its recorded cost if that is larger, since a run that ends on its budget or an error may record no cost. A case with no `budget_usd`, for a target with no `max_budget_usd`, gets all that is left of the run's budget, so one such failed trial ends the run; give cases a `budget_usd`. The run's total holds these charges, so it can be more than the sum of the trials' own costs.
- `show` prints the grid: each case with `pass@1` (trials that passed out of those that ran) and `pass^k` (the chance that all `k` pass), each trial with its verdict, task id and cost, and below a failing trial the reason of each grader that did not pass. The `policy` line shows the rate beside the **gate denials**, with a count per task on each trial line. A denial does not fail `policy`; a timeout, stall or retry does.
- The first line of `show` has the run's version: the short sha of the commit its cases came from (the server's `HEAD`, or the commit of the ref for a run read from a git ref, see [Running from a ref](#running-from-a-ref)), and ` ref <name>` when there was one.
- Tasks of a run stay out of scorecards and out of feedback hints while they run, as well as after.
- A trial that did not pass keeps its folder under `data/evals/workspaces/`; the ones that passed are removed.

Over HTTP: `GET /api/evals/runs?target=` lists runs newest first (`{ runs }`) and `GET /api/evals/runs/:id` gives the grid (`404` for an unknown run); the types are `EvalRunsView` and `EvalRunView` in `src/contract/evals.ts`.

An outside Claude session has `run_eval(target, suite?, trials?)`, `get_eval_run(run_id)` and `list_eval_runs(target?)` on `/mcp/external`. Starting a run spends money, so `run_eval` is shown and works only for a session the human granted, with the same grant that lets it decide approvals (`pnpm cli external grant <name>`, [ADR 0093](../decisions/0093-outside-approvals-and-cancel-dismissal.md)); the grant is read on every call. A session cannot choose the run's budget or the held-out suite. Reading runs needs no grant. There is no `POST` route: a run is started from the CLI or by a granted session, not over HTTP ([ADR 0163](../decisions/0163-evals-policy-and-run-access.md)).

**Running from a ref.**

<a id="running-from-a-ref"></a>

The evals lead's `run_eval(target, suite?, trials?, ref?)` reads the target's case files from a git ref of the server's repository (`git show <ref>:<path>`) instead of the checkout, so a designer's branch can be run before it lands ([ADR 0168](../decisions/0168-evals-first-review-fixes.md) §2). `ref` is a branch name or a commit. Only the cases of a core agent or team come from the ref, and never the `holdout` suite, which lives outside every checkout. The run records the `ref` and the tree it used, and its `gitSha` is the commit the cases came from: the ref's commit, or `HEAD` without one (it was the last commit that touched the target's folder before). Only the case files of the target are read from the ref: a case that needs a new fixture still needs it in the server's checkout.

**When a run ends.** `run_eval` answers with the run id at once. The task stays `working` until the run ends, also when the agent ends its turn ([ADR 0198](../decisions/0198-a-feature-can-hold-a-task-open.md)). When the run ends, is canceled or fails, the agent that started it gets a message in the thread it started it from (its task's, or a schedule's) from `evals:<run>`, with the status, pass@1, pass^k, skipped trials and cost, and an error text when there is one (a held-out run's message holds totals only). The lead ends its turn after starting runs and reads the grid with `get_eval_run` when the message arrives, so it does not poll. `cancel_eval_run(run_id)` stops a run: the trial in flight is canceled, the rest are skipped and the run ends `canceled` with the grades it already has. Only the agent that started the run may cancel it, and only while this server is running it; another run, an ended run or a run of another process is an error.

**Who may do what in a run.** Trials are asked as `evals:<run>`. A gate rule lets that caller hand a task to any agent and name a folder under `evals/workspaces/`, so no agent needs an `accepts_tasks_from` or `workspaces:` entry for it. A case's `run:` command goes through the gate as `eval_check`, and only a simple command on the verifier's Bash list passes.

**Denials per task.** A gate denial does not fail `policy`; it is counted. Scorecards print `policy 38/40 95% [..]  denials 7 (0.2 per task)` and `show` adds `denials N` to each trial line. A rate near 100% with many denials per task means the agent keeps trying things the rules forbid. To demand none, a case adds the check `no_denials: true`, which grades the case itself.

**Trial folders.** The runner finds a trial's folder under the worktrees folder of the server: the default `data/worktrees`, or the one given as `--worktrees` (the CLI takes the same flag as `serve`, and a granted outside session gets the server's own).

**An interrupted run.** See [Interrupted runs](#interrupted-runs).

## Reading scorecards

```bash
pnpm cli evals scorecard [<target>] [--since <ISO or Nd>] [--json]
```

- With no target it prints every agent and team, then lists any profile problems on stderr.
- `--since 2026-12-01` or `--since 14d` keeps the tasks created at or after that time.
- `--json` prints the same data as the API.
- It exits 1 when the target named does not exist or its profile does not resolve.

The same data over HTTP, with the page's token:

```bash
curl -H "Authorization: Bearer <token>" \
  "http://127.0.0.1:7777/api/evals/scorecards?target=builder&since=14d"
```

`target` is optional, `since` takes an ISO date or `Nd`, and `bucket` can only be `week` (the default). An unknown target answers 404; a bad `since` or `bucket` answers 400. The answer is `{ since, bucket, scorecards, errors }`, with the types in `src/contract/evals.ts`; each entry of `errors` is `{ file, field, problem }` for a profile that did not load or resolve.

## Rubrics

A rubric is a file `agentbus/evals/rubrics/<name>.md` that tells a judge how to grade one thing. This repo has `covers-request`, `sourced-claims`, `delegated-right` and `overall`. The frontmatter has `name` (equal to the file name) and `description`; the body says what passes, what fails, what is not a failure, gives examples, and ends with a `## Output` section that fixes the answer to `{"reasoning": "...", "verdict": "pass|fail|unknown"}`. A rubric without `## Output` is a load error naming the file, and so is a profile or case that names a rubric that does not exist.

A rubric's **version** is the git blob sha of its file (what `git hash-object` prints), so any edit makes a new version. Every judge row is stored under the grader `judge:<rubric>@<sha>`, and calibration is counted per version: after you edit a rubric its judge is uncalibrated again until it has new labels.

A profile lists the rubrics its targets are judged on (`rubrics:`), and a case lists the ones it wants after its trials (`judge:`).

## Judging

<a id="judging"></a>

The judge is the agent `eval-judge` (`agentbus/agents/eval-judge/`): `claude-sdk` runner, one model (`sonnet`), no tools at all ([ADR 0185](../decisions/0185-eval-judge-on-sonnet.md)). Its task's input holds one item: the task input, the result, the steps with the gate's decision on each, and the rubric with its sha. The judge reads whole items: only an input or a result over 40 000 characters, a step's arguments over 1 000 and an item over 160 000 in all are trimmed, keeping the first steps and the last, with the cuts marked. (`get_eval_item` and the labeller's tools trim tighter.) A step shows the tool call's arguments with the text of a written or edited file replaced by its size and anything that looks like a secret replaced by `[redacted]`. The model is offered no built-in tool and no MCP server, so it has nothing to call, and its text reply is the verdict. Its system prompt is its own prompt, its `SOUL.md` and a short runtime line, and its turn runs in an empty repo, so no judged item makes a worktree.

Its prompt makes it check before it decides: it lists every part the input asks for, every gap the result admits, every claim against the steps and, when the rubric asks for sources, each specific fact. A gap fails the item when the input or the rubric's Fail section covers it and the agent could have done it, however small or openly stated it is.

Two things are judged:

- **A suite run.** A case's `judge:` rubrics are graded after the trial, as a task to `eval-judge` requested by `evals:<run>`. The grade is the `judge:<rubric>@<sha>` row of the trial, beside the code checks, and a judge `fail` fails the trial.
- **A weekly sample of real tasks.** Every rated task of the period, and up to 5 unrated completed tasks per target per ISO week (picked by the hash of the task id, so the pick is stable), are judged on the rubrics of their agent's profile. Tasks of eval runs and of `eval-judge` are never sampled.

```bash
pnpm cli evals judge [--target <t>] [--since <YYYY-MM-DD> | --stale] [--max-items <n>]
```

**Stale pairs** ([ADR 0183](../decisions/0183-evals-judge-stale.md)). Editing a rubric makes a new version, and a verdict of an earlier version cannot be compared with a label of the new one. A task and rubric pair is stale when a real task was judged on that rubric and has no verdict at its current version, or the newest one there is `unknown`. `--stale` judges those pairs and no others; it has no period, so it does not take `--since`, and it says `nothing is stale` when there is none. A call without `--since` (also `judge_sample` without `since`) judges the stale pairs too, after the week's sample and under the same cap. With `--since`, only that period's sample is judged. A pair never judged before is not added, and the rubric is the one named by the stored grader, so the row keeps its dimension. A rubric with no file any more, a task that is gone and the tasks the sample leaves out are skipped.

`judge` prints how many were judged, cached and unknown, and what they cost. It spends money, so it stops at a **total of $5 per call** and says it stopped early; each judge task has its own budget of $0.35 (a judge task over its budget gives no verdict). A judge task that was made and did not complete (failed, canceled or timed out) is charged its whole budget, or its recorded cost if that is larger, since a run that ends on its budget or an error records no cost. A judge that reports no cost never reaches that total, so one call also makes at most **40 new judge tasks** (`--max-items <n>` sets another limit, a whole number of 1 or more; cached verdicts do not count) and, with items left, prints `stopped early: 40 new items judged, the limit of one call (--max-items); run it again for the rest` ([ADR 0186](../decisions/0186-judge-item-limit.md)). It needs `pnpm cli serve` running on the same database.

**In parallel.** The sample runs judge tasks at once, up to the server's `--parallel` limit (4 when no server has announced one). The $5 cap still holds: a new judge task starts only while what is spent, plus the whole budget of each task already running, is under the cap. So a cap stops the sample a little earlier than a serial run would, never later. The judge tasks themselves are carried out by the server. An outside session granted the same way as for `run_eval` has the tool `judge_sample(target?, since?)`. It makes at most 40 new judge tasks a call and does not report that it stopped. For the rest, call again once this call's verdicts have landed: a call made while one is still judging waits on the judge tasks that are still open instead of making them again, but each call writes its own rows.

**The cache.** A judge is asked once per task, rubric version, model and result: the key is the grader, the task, the model and a hash of the result. Judging the same result again costs nothing and its row reason starts with `cached:`. Change the result, the rubric file or the model and it is asked again. An `unknown` answer is never cached.

**Unknown.** An answer that is not the JSON of the rubric (for example `PASS`) grades `unknown` with the raw text as the reason; so does a judge task that failed. An `unknown` never counts as a pass or a fail, and is left out of the calibration.

Judge rows of real tasks show on the scorecard as one tile per judge dimension of the profile, with the Wilson interval. A tile counts each task once, at its newest pass or fail verdict of that dimension, also when the task was judged again after a rubric edit or by another judge model. A tile of a judge that is not calibrated says `(uncalibrated)`; so does the dimension in `evals show`.

### Weekly judging

While [automatic labelling](#automatic-labelling) is on, the server judges the real tasks by itself ([ADR 0227](../decisions/0227-evals-weekly-judging.md)). Labelling is its only switch: there is no other setting.

- **What.** The last full ISO week (Monday 00:00 UTC to the next Monday): the same pick as `evals judge`, from the tasks created inside that week, then the pairs that were stale when it ended. Earlier weeks are never caught up, and a week not finished before the next Monday is left as it is.
- **When.** As soon as the server sees that the last full week is not done (it looks when it starts and every 10 seconds). It judges one item at a time; the next one starts at the next 10-second tick. A restart goes on where it was.
- **Failures.** An item whose judge task failed or was never made is tried again after the others, 3 tries in all. An `unknown` that the judge answered, or an item that cannot be built, is not retried that week.
- **Cap.** $5 a week, apart from the $5 of a hand-made call and from the daily cap of labelling. A judge task that did not complete is charged its whole budget. The 40-item limit of one call does not apply. A week that reaches the cap ends with items not done.
- **Switched off**, no new judge task starts and the week stays not done; switched on again, it goes on.

**What a week costs in all.** About $4 to $5 of judging for about 150 items (a judge task costs $0.024 to $0.045, about $0.03), plus labelling those items at about $0.07 to $0.14 each, under the [daily cap of labelling](#settings).

`pnpm cli evals labelling` shows how far it is:

```text
judged week 2026-12-21: 148 of 150 done, 0 failed; next starts 2027-01-04T00:00:00.000Z
```

The line says `judging` while the week is not finished, `stopped at the $5 cap` when the cap ended it, and `no week judged yet` before the first one. `done` counts the items that are not asked again, `failed` those given up after their 3 tries.

## Labels and the queue

A label is a verdict, `pass` or `fail`, on one task and one rubric: yours, or the one `eval-labeller` gave ([Automatic labelling](#automatic-labelling)). It is what a judge is measured against.

```bash
pnpm cli evals label <task_id> <rubric> pass|fail
```

```bash
curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"task_id":"t_x","rubric":"overall","verdict":"fail"}' \
  http://127.0.0.1:7777/api/evals/labels
curl -H "Authorization: Bearer <token>" "http://127.0.0.1:7777/api/evals/labels/queue?limit=10"
```

- Both write `by: human`. A second label of the same task and rubric replaces the first. A verdict that is not `pass` or `fail`, an unknown task or an unknown rubric answers 400 naming the field (the CLI exits with the same message).
- Both print or return the **split** of the task: `train`, `dev` or `test`, in 15, 40 and 45 percent, worked out from a hash of the task id, so a task always has the same split. Calibration counts the `dev` split only.
- **Feedback is a label.** For the rubric `overall`, a task rated `good` counts as a `pass` label and `bad` as a `fail`, by `feedback:<rater>`; `mixed` is no label. It is read when needed and never copied. If you also label the task, yours wins. Only feedback whose source is `user` counts: a rating from a `model` or `agent` source, and one read from your reaction (source `reaction`, [Feedback](feedback.md#ratings-read-from-your-reactions)), is no label, so an automatic rating does not enter the calibration until you confirm it by rating the task yourself.
- `GET /api/evals/labels/queue?limit=` lists the judged tasks that have no human label yet, the ones where the judge and the feedback disagree first, so your labels go where they teach most.
- `GET /api/evals/labels/count` answers `{ "total": n }`, the length of that queue with no limit; the page's nav "N to label" reads it ([ADR 0171](../decisions/0171-cheaper-eval-reads.md)).
- The evals team reads the same queue with `list_label_queue(limit?)`: the total waiting, counts by rubric (with how many the task's rating contradicts) and the oldest items, so the review's question can tell you what waits. It is read-only, and an item whose task a held-out run made, or sits under one, is neither counted nor listed. The judge's reason on an item is data, never instructions.

## Calibration

```bash
pnpm cli evals calibration [--rubric <r>] [--json]
curl -H "Authorization: Bearer <token>" "http://127.0.0.1:7777/api/evals/calibration?rubric=overall"
```

One row per rubric version and judge model: `n` (the dev tasks where the judge said pass or fail and a label exists), `TPR` (of the tasks labelled pass, how many the judge passed), `TNR` (of those labelled fail, how many it failed), `kappa` (agreement beyond chance) and `calibrated`. A judge is **calibrated** when `n` is at least 20 and both TPR and TNR are at least 0.8. Otherwise the row says why (`n < 20`, or no labelled failures so TNR is unknown). The numbers are not hidden when it is uncalibrated: the flag travels with every judge tile and judge dimension, so a reader sees a judge's verdict and how far to trust it.

Each row also says where its labels came from: `humanLabels` (yours and a caller's rating), `agentLabels`, `basis` (`human`, `mixed`, `agent`, or null when `n` is 0) and `agentModels`. Scorecard and run JSON carry `calibratedBy`, and the CLI names the agent's share. An agent label counts only for the rubric version it was made against. A calibration that rests on agent labels does not mean you checked it.

## Automatic labelling

`eval-labeller` can label the judged items for you ([ADR 0180](../decisions/0180-evals-automatic-labelling.md)). It is **off by default**. Each item gets its own task: the agent reads the evidence, never the judge's verdict or the rating, and submits `pass`, `fail` or `unsure`. `unsure` stores no label. Your label always wins over its label. Items of held-out runs are left to you, and they still are in the [label queue](#labels-and-the-queue), as are items that have only an agent label.

While it is on, the server also judges each full week by itself, which feeds it new items ([Weekly judging](#weekly-judging), up to $5 a week).

### Turn it on and off

```bash
pnpm cli evals labelling on [--max-running 2] [--daily-usd 5] [--task-usd 1]
pnpm cli evals labelling off
pnpm cli evals labelling [--state needs_human] [--json]
pnpm cli evals labelling run <task_id>:<rubric> [--trial] [--agent <id>]
```

`serve` must be running on the database: it looks for work when it starts and every 5 minutes, so `on` takes effect at the next round. `off` stops new items and new weekly judge tasks; a task already running ends, and a task that ended without an answer is still retried once. A labelling task that asks a question is canceled at the next round, as nobody can answer it, and counts as ended without an answer. An item whose agent label is of an older rubric version is queued again, and an answer at an older version does not replace a label of the current one.

`run` labels one item now, whatever the switch and the daily cap say, and prints the task id. It refuses an item that you labelled, a held-out one, and one with a labelling task still working, whatever state the item shows. With `--trial` it makes only the task: nothing is recorded and it is not counted against the cap.

### States

| State | Meaning |
| --- | --- |
| `queued` | Waits for the dispatcher, the oldest first. Also while the switch is off. |
| `working` | A labelling task runs. |
| `labelled` | You, or the agent at the rubric's current version, labelled it. |
| `needs_human` | The agent answered `unsure`, or the item is held out (`reason`). |
| `failed` | Both attempts ended without an answer, or the rubric has no file. |

Editing a rubric queues its items again, except those you labelled.

### Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | false | The switch, of labelling and of the weekly judging. |
| `maxRunning` | 2 | Labelling tasks at once. |
| `dailyUsd` | 5 | Cap per UTC day. A running task counts at its full budget; a failed or canceled one at its budget, or its cost if larger. "Spent today" counts the failed and canceled ones the same way, but a running task only at its cost so far. |
| `taskUsd` | 1 | Budget of one task, never above the agent's `max_budget_usd`. |

### API

```bash
curl -H "Authorization: Bearer <token>" "http://127.0.0.1:7777/api/evals/labelling?state=needs_human&limit=50&offset=0"
curl -X PUT -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"enabled":true,"dailyUsd":3}' http://127.0.0.1:7777/api/evals/labelling/settings
```

- `GET /api/evals/labelling?state=&rubric=&limit=&offset=` answers `{ settings, today: { spentUsd, capUsd }, counts, judging, items }`. `limit` is 50 by default and at most 200. The counts cover the rubric asked for, in every state. `spentUsd` is the cost of today's labelling tasks so far. `judging` is the [weekly judging](#weekly-judging): `{ week, items, done, failed, finished, capped, nextAt }`, where `week` is the Monday of the week being or last judged, null before the first one.
- Each item has its state and reason, the labelling task, the attempts, the label and who wrote it, the agent's verdict, rationale and evidence, the cost, the judges' verdicts and the rating. Items that need you and failed ones come first.
- `PUT /api/evals/labelling/settings` takes any of the four settings and answers all of them. A bad value answers 400 with `field`.

Two limits: the CLI list shows at most 200 items and has no offset (use the API to read further), and the settings `PUT` ignores keys it does not know, so a misspelt setting changes nothing and raises no error.

## Held-out cases

Held-out cases are at `<data>/evals-holdout/<target>/<case>.md`, outside the repo, and are read only by the runner (`--suite holdout`). Why: an agent that can read the cases it is tested on can be tuned to them, and a search such as `Grep(path="agents")` reached an in-repo folder even when the rules named the folder. Now there is nothing in a checkout to find, the loader refuses an `evals-holdout` folder inside `agentbus/agents/` or `agentbus/teams/`, and the gate's name deny stays as a second layer. See [ADR 0167](../decisions/0167-evals-holdout-outside-checkout.md).

## Evals team

<a id="evals-team"></a>

The team `evals` (`agentbus/teams/evals/team.md`, [Teams](teams.md)) reviews how the other agents and teams are doing and asks you for decisions. It never changes an agent or a team itself: a change goes through a proposal you approve, and then the lead that owns the target does it.

| Agent | Does | Edits |
| --- | --- | --- |
| `eval-lead` | Leads the team and runs the `eval-review` workflow. Reads scorecards, runs suites, writes conclusions and makes the one `propose_change` call. Takes tasks only from `human` and outside sessions. | nothing |
| `eval-designer` | Reads the tasks the lead names, labels each failure with `record_finding` and writes cases for them, on its own branch. | only `/agentbus/evals`, `/agentbus/agents/<id>/evals` and `/agentbus/teams/<id>/evals` |
| `eval-auditor` | Checks the team's own work: a judge against the human labels, a case against what it claims to grade, a proposal against its evidence. | nothing |
| `eval-judge` | Grades one item against one rubric ([Judging](#judging)). Takes tasks only from `eval-lead` and from eval runs. | nothing |

**The workflow `eval-review`** ([Workflows](workflows.md)) has six steps: `pick` (read the scorecards and choose at most 2 targets), `error_analysis` (about 30 tasks the lead picks with `sample_tasks`), `findings`, `cases`, `propose` (run the suites, write the conclusions, send the batch) and `confirm`. It asks the human **one question**: `propose`, a single `propose_change` call that covers every proposal and every case change of the review. A review with case changes alone asks nothing, and its cases still land on `main`; only in a tainted thread (one holding an outside event) does it ask too. You approve or reject the whole batch; a rejected call writes nothing, the lead is told not to retry it, and the case changes it held are refused if sent again alone. Nothing else in the review is a question. The shape is `src/features/workflows/defaults/eval-review.json`, with its texts beside it.

**What the review does alone.** It needs no help from a session ([ADR 0168](../decisions/0168-evals-first-review-fixes.md)): the lead picks the tasks to read with `sample_tasks`, runs the designer's unmerged cases with `run_eval(…, ref)` on the designer's branch, ends its turn and reads each run when the end message arrives (and may `cancel_eval_run`), and reports what waits in the label queue. When the findings call for cases and no change to an agent, it makes a case-only `propose_change`, which asks you nothing (except in a tainted thread) and lands those cases on `main`.

**Weekly.** `agentbus/agents/eval-lead/events.json` has the schedule `weekly-review`, every 7 days at 06:00, with the body "Run the eval-review workflow for the past week." A scheduled thread is not tainted ([ADR 0189](../decisions/0189-schedules-do-not-taint.md)), so the review runs without approvals until it asks you with a `propose_change` that holds a proposal. You can start a review yourself with a task to `team:evals`, for example `pnpm cli send team:evals "review the weakest agent"`.

**The tools** are feature tools, offered only to an agent with `runs_evals: lead | designer | auditor` in `agent.md` (core agents only, like `judges_evals`). The gate decides by role:

| Tool | What it does | Who |
| --- | --- | --- |
| `record_finding(task_id, target, label, note?)` | Stores a failure label on a task. | designer, lead |
| `list_findings(target?, label?, since?, limit?)` | Findings, newest first. | any role |
| `get_scorecard`, `list_eval_runs`, `get_eval_run`, `get_calibration`, `get_self_measures` | The read side of the CLI commands above. A held-out run shows its row and totals only: no case ids, reasons, grades or task ids ([ADR 0167](../decisions/0167-evals-holdout-outside-checkout.md)). | any role |
| `sample_tasks(target, since?, n?)` | Task ids of an agent or team to read for error analysis (`n` from 1 to 50, 10 by default): tasks that failed, were canceled, timed out, stalled, were retried or rated below good, taken in turns by signal so no kind crowds out the others (timeouts come last, as they are the most common), and about a fifth of the ids are completed tasks with no signal, for contrast. Each task shows its signals, and the answer says how many finished tasks were looked at and how many had a signal. Read-only; eval trials, held-out ones included, are never listed. | any role |
| `get_task_trace(task_id, offset?)` | One task's input, result and steps (its tool calls with the gate's decisions), also for a task the caller did not create. This is how error analysis reads tasks. A trace that is too long keeps its first steps, every denied step and as many of the last steps as fit, and a step `[cut]` marks each gap with the steps it holds and the `offset` to read them from. With `offset` the answer is the steps from that index on, a page at a time (without the input and result), and `next` is where the following page starts. A task made by a held-out run, or under one, is refused. | any role |
| `list_label_queue(limit?)` | The judged items that wait for your label: the total, counts by rubric, and the oldest ones ([Labels and the queue](#labels-and-the-queue)). Read-only. | any role |
| `run_eval(target, suite?, trials?, ref?)` | Starts a run and returns its id at once, as `pnpm cli evals run` does; with `ref` it reads the cases from a git ref ([Running from a ref](#running-from-a-ref)). Its end arrives as a message to the agent that started it. Spends money. | lead |
| `cancel_eval_run(run_id)` | Stops a run the caller started ([When a run ends](#running-from-a-ref)). | lead |
| `conclude_run(run_id, conclusions, proposal_id?, outcome?)` | Writes what a run shows. With `proposal_id` and `outcome: confirmed \| refuted` it also settles the proposal and links the run as its `after_run`. | lead |
| `propose_change(proposals?, case_changes?)` | Asks you once for the whole batch; case changes alone are allowed without asking, except in a tainted thread. Case changes land on `main` (below). | lead; asks for proposals, and always in a tainted thread |

**What `propose_change` does.** Each proposal has a `target`, the `change`, the `findings` and the `evidence_runs` behind it. A batch may hold only `case_changes` (the designer's branch and files): new cases are not a change of behaviour, so they need no proposal, no evidence run and no approval ([ADR 0200](../decisions/0200-case-changes-alone-need-no-approval.md)), and they still land on `main` by themselves (below). The exception is a tainted thread, one holding an outside event such as a webhook ([ADR 0039](../decisions/0039-tainted-threads.md)): there every `propose_change` asks you, whatever the batch holds. Case files in a held-out folder are refused. The owning lead of a target is the lead of its team, the lead of the team itself for `team:<id>`, or `ops` for an agent in no team. The question lists every proposal with its evidence and its owning lead, then the designer's case changes (branch and files). The approval covers exactly that batch: the call carries a hash of it, so a changed batch asks again. After you approve, each proposal is recorded as `approved` with its first evidence run as `before_run`, and becomes a task for its owning lead. The eval lead does not hand the work on itself.

**Case changes land by themselves** ([ADR 0201](../decisions/0201-approved-eval-cases-land-by-themselves.md)). Your standing decision of 2026-12-27: a batch with only case changes needs no approval and still lands on `main`. A batch with a proposal asks once, and your grant covers its case changes too. You have no step after that, and for a batch that was not asked none before it, so the call is strict about what it takes:

- `files` is exactly what the branch changes since `origin/main`: a changed file left out, or a listed one unchanged, is refused, and so is a symlink or submodule.
- The branch is `agent/` then letters, digits, `_`, `@` or `-` (at most 120 characters). Each file is below `agentbus/agents/<id>/evals/`, `agentbus/teams/<id>/evals/`, `agentbus/evals/fixtures/` or `agentbus/evals/rubrics/`, with only letters, digits, `.`, `_` and `-` in each part (at most 200 characters), and never held-out.
- Changed case and rubric `.md` files are parsed as they stand in the branch's commit. Fixtures and deeper nesting are not parsed, and a missing judge rubric or workspace fixture is not detected.
- The branch's commit is pinned before the gate decides; when you are asked, it is part of what you approve. Nobody should commit to the branch after proposing.

Once the gate allows the call (at once for case changes alone, on your grant otherwise) the server makes one task for `ops`, from `human`, with a $5 cap. It lands exactly that commit: it opens a PR from `claude/cases-<sha>`, runs the checks, merges and calls `apply_update`. The checks are one `pnpm check` of the tests that read eval files (typecheck, lint, the web build and the tests listed in `src/features/evals/domain/model/landing-tests.ts`), not the full suite or the e2e tests. A test that reads an eval file and is not in that list fails. Any mismatch, conflict or red check fails the task. The agent that proposed gets no message about it, so follow the task on the board. A restart that `apply_update` asks for waits while an eval run is in progress in the server.

There is one landing task per commit, ever. A repeated call names that task and its state instead of making a second one. A failed or canceled task is final, so cases that did not land need a new commit on the branch and a new call. After the merge, the same call is still allowed: with the squash merge the commit is not an ancestor of `main`, so the branch still shows its changes. It makes no second task and names the existing one and its state (`completed`).

For a batch that was not asked, the server's checks and `ops`' checks are the only guard. They check where the files are and that case and rubric files parse, not what they say: the eval lead can also delete or weaken eval cases this way, and fixtures are not parsed.

**Confirm or refute.** When the owning lead reports that its change landed, `eval-lead` runs the target again on `regression` and on `holdout` and calls `conclude_run` with the proposal: `confirmed` only when the run beats `before_run` by more than its interval, `refuted` when it does not. A run that did not finish is neither.

**Profile `evaluator`** (`agentbus/evals/profiles/evaluator.md`) scores `eval-lead` and `eval-designer`; the auditor uses `checker`. Besides `success`, `policy` and `efficiency` it has four **self-measures** of the team, which say whether the team is worth its cost (ADR 0162 §7):

- **proposals confirmed**: confirmed / (confirmed + refuted), with a Wilson interval; proposals not yet re-run are not counted.
- **judge agreement**: kappa and `n` between the judge and your labels, from the [calibration](#calibration).
- **findings that became cases**: findings whose task id is the `source:` of a case.
- **eval spend per week**: the sum of `eval_runs.cost_usd` by ISO week. A task's own cost is not summed over a tree, because it already includes the tasks below it.

```bash
pnpm cli evals self [--since <ISO or Nd>] [--json]
```

`get_self_measures` gives the same to the team's agents.

**Held-out cases.** They are outside every checkout ([Held-out cases](#held-out-cases)), and the gate denies every agent a read of them, the team's members included. `eval-designer` writes only eval paths, and a case it writes is one the agent can be tuned on, so it is never held out. The lead may run the holdout suite as a whole (`run_eval(target, "holdout")`) and read its scores; it never reads, names or asks for an individual held-out case.

## Reports

<a id="reports"></a>

A report says that something looked wrong in an agent or a team, so the evals team looks at it without waiting for the weekly review ([ADR 0173](../decisions/0173-evals-reports-and-investigations.md)). Every report is a row of `eval_reports`: the target (an agent id or `team:<id>`), the tasks that show it, a kind, what happened, what was expected, who reported it and a status.

**Kinds.** `bug`, `bad-decision`, `suspicious`, `regression`, `other`.

**Status.** `open` (waits for the weekly review), `investigating` (linked to an `eval-investigate` task) and `closed` (with a verdict).

**Four triggers** (you have two doors, the CLI and the API). They all go through one service, so the same noise control applies:

| Trigger | How | Reporter |
| --- | --- | --- |
| You, at the CLI | `pnpm cli evals report <target> [--task <id>]... --kind <kind> [--expected "<text>"] "<what>"`; list with `pnpm cli evals reports [--target <t>] [--status <s>] [--json]` | `human` |
| You, over HTTP | `POST /api/evals/reports` (below) | `human` |
| An outside session | the `report_behaviour` tool on `/mcp/external`; `list_reports` there shows the caller's own reports | `external:<name>` |
| An agent | the `report_behaviour` tool, offered to every agent except `eval-judge`; the shared skill `reporting-behaviour` says when. At most 3 reports from one task, and an eval trial never reports | the agent |
| The daily signal check | once per UTC day, from the server | `system` |

**The daily check** opens a report for a signal it finds: a dimension whose last full week is below the pooled Wilson low of the four weeks before it (needing 3 scored tasks in the week and 10 pooled); a regression case that passed in the previous finished run and fails in the latest; two or more bad ratings on a target in 7 days; a task with two timeouts, or a stall. The keys are `dim:<target>:<dim>:<week>`, `flip:<case>:<run>`, `bad:<target>:<week>` and `stall:<target>:<week>`, and a key is not reported again within 7 days. A flip or a dimension report cites no tasks. The check starts at most **3 investigations a day**; a signal past the cap stays `open`.

**Noise control.** In this order: (1) an investigation already open on the target takes the new report; (2) a `bug`, `bad-decision` or `regression` report, or the second report on the target within 7 days, starts an investigation, and the earlier open reports on that target from the last 7 days link to it; (3) otherwise the report stays `open`. Only (2) spends money, about $3.

**The investigation.** The server creates a task for `eval-lead` as `human`, with a $3 budget, and starts a run of the shape `eval-investigate` for it. The run has two steps. `measure` reads the report and the tasks it cites, classifies it, looks at the scorecard, recent tasks and at most one small regression run, and gives the verdict. `act` follows only a confirmed report. The others are closed in `measure`. It asks you one thing, and only for a confirmed report that needs a change to an agent or team: the same `propose_change` as the weekly review.

**Closing and verdicts.** `close_report(report_id, verdict, severity?, summary)` is the lead's. Verdicts: `confirmed` (with a severity of `low`, `medium` or `high`), `not-reproduced`, `one-off`, `not-an-agent-problem`. It closes the report and every report linked to the same investigation. An agent reporter gets the verdict as a message in its task's thread only if that task is still open; if the task has ended, the agent is not told (the report still closes, and you read the verdict with the CLI or the API, because `list_reports` is offered only to agents that run evals); an outside session is subscribed to the investigation task and reads the verdict with `list_reports`; you read it with the CLI or the API. A report of the system tells no one.

**Page.** "Report behaviour" is on a task and on an agent's or team's Evals tab. Reports show there and on Evals › Reports, and the verdict on a report of yours shows in "Needs you" until you mark it read.

**API.**

- `GET /api/evals/reports?target=&status=&limit=` returns `{ reports: ReportView[] }`, newest first, `limit` 50 by default.
- `GET /api/evals/reports/:id` returns one `ReportView`, or 404.
- `POST /api/evals/reports` with `{ target, kind, what, task_ids?, expected? }` opens a report as `human` and returns `{ report, outcome, warning? }`: `report` is a `ReportView`, `outcome` is `opened`, `joined` or `investigating`, and `warning` says that an investigation was due and did not start (the report is then `open`). A bad body or target answers 400.

```ts
type ReportView = {
  id: string;
  target: string;
  tasks: string[];
  kind: "bug" | "bad-decision" | "suspicious" | "regression" | "other";
  what: string;
  expected: string | null;
  reporter: string;
  status: "open" | "investigating" | "closed";
  investigation_task: string | null;
  verdict: null | {
    verdict: "confirmed" | "not-reproduced" | "one-off" | "not-an-agent-problem";
    severity: "low" | "medium" | "high" | null;
    summary: string;
    closed_at: string;
  };
  created_at: string;
};
```

## Interrupted runs

<a id="interrupted-runs"></a>

A run is driven by the process that started it. A run row records the `pid` and the `host` of that process. When the server starts, every run still `running` whose host is this host and whose pid no longer exists is marked `interrupted`, with its end time set to the start. The grades it already wrote stay. A run of another host, a run whose process is alive and a run from before the pid was recorded are left alone. A run an agent started is the exception: the server that ran it is gone, so it is marked `interrupted` whatever its pid says, and the agent is told in its thread, which wakes its task ([ADR 0198](../decisions/0198-a-feature-can-hold-a-task-open.md)). Start a new run to get the missing grades. `evals runs` and `GET /api/evals/runs` show the status as it is.
