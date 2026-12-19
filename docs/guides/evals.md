# Evals: scorecards, profiles, cases and runs

An eval says how well an agent or a team does its work. The project has two halves so far:

- **Scorecards**, computed when you ask from what the system already stored, with no new runs and no model calls.
- **Case suites**, run as real tasks with k trials each and graded by code checks.

Judges, labels and the evals team come later. Design: [ADR 0162](../decisions/0162-evals.md), amended by [ADR 0163](../decisions/0163-evals-policy-and-run-access.md); research: [docs/research/evals](../research/evals/README.md).

## Targets

A target is an agent id (`builder`, or `<plugin>.<name>` for a plugin agent) or `team:<id>`. A team's scorecard counts the trees of tasks it ran: the root task and all the tasks below it.

## What a scorecard shows

Each pass rate comes with its `n` (how many tasks it was judged on) and a Wilson 95% interval, so `success 41/52 79% [66-88%]` means 41 of 52 passed, and the true rate is between 66% and 88% with 95% confidence. Few tasks give a wide interval; read it before reading the percentage. A scorecard has the whole range, one line per UTC week (the week starts on Monday), and the versions.

| Dimension | Pass means | Notes |
| --- | --- | --- |
| `success` | the task ended `completed` | `failed` counts as a fail. Tasks the caller canceled are left out of the rate and shown apart as `canceled N`. |
| `rating` | the caller rated it `good` | `mixed` and `bad` count as fails; the three are counted separately. Needs [feedback](feedback.md). |
| `verified` | a verifier or reviewer passed it on the first try | From the `Verdict:` line of the checker's task. Unknown verdicts are not counted. |
| `policy` | no timeout, stall or retry | Gate denials do **not** fail it ([ADR 0163](../decisions/0163-evals-policy-and-run-access.md)): they are shown as a number, **denials per task**, beside the rate. A denial means the gate did its job. |
| `efficiency` | numbers, not pass or fail | Cost per successful task, turns, tool calls, median wall time. |
| `collaboration` | numbers, for leads and teams | Subtasks per task, depth, rework, questions and approvals per task. |

A **version** is a git commit that touched the folder of the target: `agents/<id>/` for an agent, `teams/<id>/` for a team, and the plugin's own repo for a plugin agent. It is shown as `sha7 date subject`, newest first, so you can see whether the rate moved after a change. Outside a git repo there are none.

Tasks that belong to eval runs, and the tasks below them, are left out of every scorecard, including trials still running.

## Profiles

A profile is a file `evals/profiles/<name>.md` that says which of the dimensions above a target's scorecard shows, plus the role dimensions and rubrics that later parts will grade:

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

A case is a task input with success checks (ADR 0162 §4). It is a markdown file at `agents/<id>/evals/<suite>/<case>.md`, or `teams/<id>/evals/<suite>/<case>.md`, or the same under a plugin's `.agentbus/agents/` or `.agentbus/teams/`. `<suite>` is `regression` (should pass nearly always) or `capability` (the growth target); held-out cases live elsewhere, below. The frontmatter has `suite`, `trials` (default 3), `workspace` (`fixture:<name>`, a copy of `evals/fixtures/<name>/`, or `{ repo: <path>, ref: <sha> }`), `budget_usd`, `checks`, `judge` (rubric names, kept for later) and `source` (the task it came from). Each check names one `dim` and one grader: `state`, `run`, `files_within`, `no_denials`, `max_questions`, `max_cost_usd`, `max_turns` or `result_matches`. The body is the task input; an optional `## Reference` section says what a passing answer holds. The examples are `agents/builder/evals/regression/add-slugify.md` and `agents/reviewer/evals/regression/seeded-off-by-one.md`, over the fixture `evals/fixtures/small-ts/`.

A case that does not parse is a load error naming the file and the field (`loadCases` in `src/features/evals/adapters/cases.ts`); the other cases still load. Running them is below.

**Held-out cases** live outside every checkout, at `<data>/evals-holdout/<target>/<case>.md` (`<target>` is the id verbatim: `scout`, `team:evals`, `acme.helper`), so a search of `agents/` cannot reach them (ADR 0164). The runner reads them there. An `evals-holdout` folder under `agents/<id>/evals/` or `teams/<id>/evals/` is a load error and its cases are not loaded. The gate also denies every agent a read, search or command that names the folder, or a search of the data folder (`eval_holdout/1`, an invariant deny). Tune a change on the other suites and confirm it on `--suite holdout`. An outside session cannot run them.

**Fixtures.** `workspace: fixture:<name>` copies `evals/fixtures/<name>/` into a fresh git repo for each trial. The one fixture is `small-ts`: a tiny TypeScript package (`src/words.ts`, tests in `test/`) with no dependencies, whose `pnpm test` is what the `checks-pass` check of `add-slugify` runs. Its `pnpm test` runs `node --test`, so a fixture needs no install step and a trial starts at once.

**Where the cases of a target live.** Agents: `agents/<id>/evals/<suite>/`; teams: `teams/<id>/evals/<suite>/`; plugins: under their own `.agentbus/`. The same layout is in [Adding an agent](adding-an-agent.md) and [Teams](teams.md).

## Running suites

A run plays a target's cases as real tasks: `k` trials each, every trial in a fresh git repo under `data/evals/workspaces/<run>/`, asked as `requested_by: evals:<run>`. Core's cases and each registered plugin's are read on every run, so a plugin agent's cases belong to `<plugin>.<name>`. The tasks are carried out by the server, so `pnpm cli serve` must be running on the same database.

```bash
pnpm cli evals run <target> [--suite regression|capability|holdout] [--trials <k>] [--budget <usd>]
pnpm cli evals runs [<target>] [--json]
pnpm cli evals show <run_id> [--json]
```

- `run` prints the run id at once, then waits for the grades and exits 1 if the run itself failed. Without `--suite` it runs `regression`; `--trials` replaces each case's own count; `--budget` caps the whole run (default $5, trials after that are skipped and shown as such).
- `show` prints the grid: each case with `pass@1` (trials that passed out of those that ran) and `pass^k` (the chance that all `k` pass), each trial with its verdict, task id and cost, and below a failing trial the reason of each grader that did not pass. The `policy` line shows the rate beside the **gate denials**, with a count per task on each trial line. A denial does not fail `policy`; a timeout, stall or retry does.
- Tasks of a run stay out of scorecards and out of feedback hints while they run, as well as after.
- A trial that did not pass keeps its folder under `data/evals/workspaces/`; the ones that passed are removed.

Over HTTP: `GET /api/evals/runs?target=` lists runs newest first (`{ runs }`) and `GET /api/evals/runs/:id` gives the grid (`404` for an unknown run); the types are `EvalRunsView` and `EvalRunView` in `src/contract/evals.ts`.

An outside Claude session has `run_eval(target, suite?, trials?)`, `get_eval_run(run_id)` and `list_eval_runs(target?)` on `/mcp/external`. Starting a run spends money, so `run_eval` is shown and works only for a session the human granted, with the same grant that lets it decide approvals (`pnpm cli external grant <name>`, [ADR 0093](../decisions/0093-outside-approvals-and-cancel-dismissal.md)); the grant is read on every call. A session cannot choose the run's budget or the held-out suite. Reading runs needs no grant. There is no `POST` route: a run is started from the CLI or by a granted session, not over HTTP ([ADR 0163](../decisions/0163-evals-policy-and-run-access.md)).

**Who may do what in a run.** Trials are asked as `evals:<run>`. A gate rule lets that caller hand a task to any agent and name a folder under `evals/workspaces/`, so no agent needs an `accepts_tasks_from` or `workspaces:` entry for it. A case's `run:` command goes through the gate as `eval_check`, and only a simple command on the verifier's Bash list passes.

**Denials per task.** A gate denial does not fail `policy`; it is counted. Scorecards print `policy 38/40 95% [..]  denials 7 (0.2 per task)` and `show` adds `denials N` to each trial line. A rate near 100% with many denials per task means the agent keeps trying things the rules forbid. To demand none, a case adds the check `no_denials: true`, which grades the case itself.

**Trial folders.** The runner finds a trial's folder under the worktrees folder of the server: the default `data/worktrees`, or the one given as `--worktrees` (the CLI takes the same flag as `serve`, and a granted outside session gets the server's own).

**An interrupted run.** A run is driven by the process that started it (the CLI, or the server for a granted session). If that process stops, its run stays `running` in the store; nothing marks it. Start a new run to get grades.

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
