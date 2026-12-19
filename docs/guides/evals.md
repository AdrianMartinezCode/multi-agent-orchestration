# Evals: scorecards and profiles

An eval says how well an agent or a team does its work. So far the project has the first half: **scorecards**, which are computed when you ask from what the system already stored, with no new runs and no model calls. Design: [ADR 0162](../decisions/0162-evals.md); research: [docs/research/evals](../research/evals/README.md).

## Targets

A target is an agent id (`builder`, or `<plugin>.<name>` for a plugin agent) or `team:<id>`. A team's scorecard counts the trees of tasks it ran: the root task and all the tasks below it.

## What a scorecard shows

Each pass rate comes with its `n` (how many tasks it was judged on) and a Wilson 95% interval, so `success 41/52 79% [66-88%]` means 41 of 52 passed, and the true rate is between 66% and 88% with 95% confidence. Few tasks give a wide interval; read it before reading the percentage. A scorecard has the whole range, one line per UTC week (the week starts on Monday), and the versions.

| Dimension | Pass means | Notes |
| --- | --- | --- |
| `success` | the task ended `completed` | `failed` counts as a fail. Tasks the caller canceled are left out of the rate and shown apart as `canceled N`. |
| `rating` | the caller rated it `good` | `mixed` and `bad` count as fails; the three are counted separately. Needs [feedback](feedback.md). |
| `verified` | a verifier or reviewer passed it on the first try | From the `Verdict:` line of the checker's task. Unknown verdicts are not counted. |
| `policy` | no gate denial, timeout, stall or retry | The task is clean when all four are zero; the counts are shown too. |
| `efficiency` | numbers, not pass or fail | Cost per successful task, turns, tool calls, median wall time. |
| `collaboration` | numbers, for leads and teams | Subtasks per task, depth, rework, questions and approvals per task. |

A **version** is a git commit that touched the folder of the target: `agents/<id>/` for an agent, `teams/<id>/` for a team, and the plugin's own repo for a plugin agent. It is shown as `sha7 date subject`, newest first, so you can see whether the rate moved after a change. Outside a git repo there are none.

Tasks that belong to eval runs are left out of every scorecard, and a team's tree with them. Suites and runs come in a later part.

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

A case is a task input with success checks (ADR 0162 §4). It is a markdown file at `agents/<id>/evals/<suite>/<case>.md`, or `teams/<id>/evals/<suite>/<case>.md`, or the same under a plugin's `.agentbus/agents/` or `.agentbus/teams/`. `<suite>` is `regression` (should pass nearly always), `capability` (the growth target) or `evals-holdout` (held-out cases). The frontmatter has `suite`, `trials` (default 3), `workspace` (`fixture:<name>`, a copy of `evals/fixtures/<name>/`, or `{ repo: <path>, ref: <sha> }`), `budget_usd`, `checks`, `judge` (rubric names, kept for later) and `source` (the task it came from). Each check names one `dim` and one grader: `state`, `run`, `files_within`, `no_denials`, `max_questions`, `max_cost_usd`, `max_turns` or `result_matches`. The body is the task input; an optional `## Reference` section says what a passing answer holds. The examples are `agents/builder/evals/regression/add-slugify.md` and `agents/reviewer/evals/regression/seeded-off-by-one.md`, over the fixture `evals/fixtures/small-ts/`.

A case that does not parse is a load error naming the file and the field (`loadCases` in `src/features/evals/adapters/cases.ts`); the other cases still load. Running cases comes in a later part.

**Held-out cases** live in a folder named `evals-holdout`. The runner reads them in code; the gate denies every agent a read, search or command that names the folder (`eval_holdout/1`, an invariant deny).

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
