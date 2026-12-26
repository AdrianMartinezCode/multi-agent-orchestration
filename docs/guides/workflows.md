# Workflows

A workflow is a folder of markdown that tells an agent how to carry out a kind of work. It has no fixed shape: a sequence, a graph, a router, protocols, checklists, a runbook, or a mix. Why: [ADR 0108](../decisions/0108-workflows.md).

## Folder contract

```
workflows/dev-change/
  WORKFLOW.md          name, description; the body says how to use the workflow
  spec.md build.md …   files of the workflow
  protocols/retry.md   a group: its folder name is its label
  hotfix/WORKFLOW.md   a sub-workflow: its files belong to it
```

- Any folder holding `WORKFLOW.md` is a workflow. Every other `.md` below it is one of its files. A subfolder with its own `WORKFLOW.md` is a sub-workflow; one without is a group. Files that are not `.md` are ignored (not listed, not readable).
- `WORKFLOW.md` frontmatter: `name` (the folder name, `[a-z0-9-]+`), `description` (one line, at most 300 characters). Unknown keys are errors.
- Other files: `name` (the file name, unique in its level) and `description` are required. Optional: `agent` (an agent in `agents/`; not checked against team membership), `gate: human`, `next: [names]` (files or sub-workflows of the same level; `[]` is terminal), `order` (an integer, sorts within its group only).
- Sub-workflows nest at most 3 deep (the root is depth 1).
- A broken workflow fails at load with an `AgentConfigError` naming the file and the field. Quote a `description` that holds a colon.

## Kinds

`kind:` in `WORKFLOW.md` says how the workflow is run: `sequence` (the default: files read in order, as above), `verification-loop` (a maker and verifiers, repeated until it passes or a limit is hit) or `adaptive` (a planner sizes a plan to the task). A kind may add keys to `WORKFLOW.md` and to its files, checks them at load, adds a note to the router, and has its own panel on the page. A kind may also say where an open run is for the step chip (`verify 2/3`, `build 3/5`, [ADR 0123](../decisions/0123-kind-run-steps.md)). A kind is a file in `src/core/domain/workflows/kinds/` and a panel in `web/src/components/workflow-kinds/` ([ADR 0122](../decisions/0122-workflow-kinds.md)).

## Where they live

`agents/<id>/workflows/<name>/`, `teams/<id>/workflows/<name>/` and the shared `workflows/<name>/`. An agent's names resolve to its own folder, then its team's, then the shared one. A team's names resolve to the team's folder, then the shared one. Never merged.

## Attaching

```yaml
workflows: [dev-change]   # in agent.md (any runner) or team.md
```

An agent may read its own workflows and its team's. Its prompt gets a `## Workflows` block listing its own, and its team's when it leads the team.

## The router

`read_workflow("dev-change")` builds the router from frontmatter every time, one level deep:

```
# Workflow dev-change
<WORKFLOW.md body>

## Files
- spec.md — … Agent: architect. Gate: human. Next: build.

## protocols
- protocols/retry.md — …

## Sub-workflows
- hotfix — … Read with read_workflow("dev-change/hotfix").

Read a file with read_workflow("dev-change", "<path>").
```

Root files come first, then groups by folder path; inside a group by `order` (missing last), then name. Adding a file needs no other edit.

## The tool and the gate

`read_workflow(workflow, file?)`: `workflow` is a name or a path of sub-workflow names (`dev-change/hotfix`); `file` is a relative `.md` path of that level (no `..`, not absolute, not a sub-workflow's file). The body comes back without frontmatter, cut at 64 KB. The gate allows any path below a workflow the agent may read (`own_workflow/2` holds the root names). A sub-workflow added while the server runs is readable at once, and a missing one returns an error from the tool.

## Running one

A step is a `create_task` whose input begins `Workflow: <name>, file: <path>`. `gate: human` means `update_task` with `input-required` when there is a caller, `ask_human` when not. Nothing enforces order or gates yet.

A run, as the Workflows view counts it, is a task whose input begins `Workflow: <name>`, without its steps (subtasks with the same header). When the lead's own task names the workflow only in its body (a request in prose), that task is the run of the steps below it, and the run stays open while it is.

## Examples

- `dev-change` (`workflows/dev-change/`): shared, attached by team `dev`. A sequence: files with `next:` and `gate: human`, each handed to an agent as a task.
- `server-health` (`agents/ops/workflows/server-health/`): owned by agent `ops`. A runbook: `WORKFLOW.md` plus a `checks/` and a `protocols/` group, no root files and no `next:`. The agent picks the checks that fit the symptom; `order:` only sorts the list from cheapest to most expensive. Its router:

```
# Workflow server-health
<WORKFLOW.md body>

## checks
- checks/server.md — Is the server up, and when did it last start or restart?
- checks/stuck-tasks.md — Find tasks that look stuck, without touching them.
- checks/pending-human.md — Which tasks wait on a person, and what you cannot see of it.
- checks/worktrees.md — Count the worktree folders and find the ones left by finished tasks.
- checks/restarts-and-rules.md — Did a recent merge or rule change explain a restart or a denial?

## protocols
- protocols/confirm-before-acting.md — …
- protocols/hand-off.md — …
- protocols/report.md — …

Read a file with read_workflow("server-health", "<path>").
```

## Bug hunt

`bug-hunt` (`workflows/bug-hunt/`) is a sequence of eight steps run by `bughunt-lead` of team `bughunt`: scope, map, crawl, validate, rank, fix, review, finish. A find-only hunt ends at rank. [How to ask for one](teams.md#hunting-the-bugs-of-a-repo), with an example of each kind, is in the teams guide; why it is built this way is [ADR 0199](../decisions/0199-bug-hunt-team.md). What the first runs showed is in [first runs](../plan/bug-hunt/first-run.md); fixing has not run for real yet.

**It asks** for the scope and budget in `scope` and for the bugs to fix in `rank`, each only when the task does not say. Say "find only" or what to fix: a hunt waiting at `rank` holds up the next one. **It returns** a ranked, validated bug list, and after fixes a local branch to merge.

**What it costs.** These are estimates, to agree as the task's budget:

| Size | Areas | Find | Fix |
|---|---|---|---|
| Small | 1 to 3 | $15 | $15, at most 2 packages of fixes |
| Medium | 4 to 6 | $30 | $24, at most 3 packages; $15 of it in the same task |
| Large | 7 or 8 | $45 | $30, at most 4 packages, in a second task |

Find plus fix in one task is at most $45: a medium hunt fixes what fits below that and leaves the rest to a follow-up task. The lead keeps to the budget on its own; the gate enforces only the $50 ceiling of its task. A hunt also stops at 20 subtasks, which a medium hunt at its maximums would pass: the lead fixes what fits and ends the report with the follow-up task. A repo with more than 8 areas needs a second hunt.

**Limits.**

- **Hunt only repos you trust.** A hunt runs the repo's own install scripts and tests on this machine.
- Tests run for Node (pnpm and npm), Python, Go, Cargo and `make test`. In another language findings are confirmed by reading the code, the report says so, and nothing is fixed.
- Node dependencies install with `pnpm install --frozen-lockfile` or `npm ci`, so the repo needs the matching lockfile.
- A Python repo works best with `uv` (`uv run pytest`). Without it only `builder` may install packages, so when its dependencies are not already on the machine the tests cannot run: findings are confirmed by reading the code and nothing is fixed.
- Tests that already fail are listed to the agents that fix and check, and do not count against a fix.
- A commit hook is never skipped. A hook that runs the tests refuses every fix while a test already fails, unless that test is one of the bugs picked: the fixes then stay uncommitted in the builder's worktree, and the report says where.
- The page of another repo is opened with `npm run dev`, `npm start` or a URL the task gives. Otherwise its UI is read as source and reported as not opened. npm refuses a repo whose `package.json` requires another package manager in `devEngines`: give a URL.
- The hunt covers the last commit, not uncommitted work.
- It leaves worktrees and branches behind (`pnpm cli worktrees --prune`).

## See what is there

`pnpm cli workflows [--json]` lists every workflow folder with its owner, file and sub-workflow counts, who attaches it, load errors, and `workflows:` names that resolve nowhere. The text output names a kind other than `sequence` after the workflow's name: `verify-change (verification loop)`, `adaptive-change (adaptive)`; `--json` carries `kind` on every row that loads.

The server gives the page the same listing: `GET /api/workflows` (rows with `errors` of their own) and `GET /api/workflows/:name`, which adds the folder, the `WORKFLOW.md` body and `steps`: the files at the root of the workflow (not groups, not sub-workflows) in router order, each with `id` (file name), `title` (its description) and, when set, `order`, `agent`, `gate` and `next`. A workflow that fails to load answers with its errors and no steps; an unknown name is a 404 ([ADR 0115](../decisions/0115-thread-summary-and-workflows-api.md)).

## Verification loops

`kind: verification-loop`: a maker, one or more verifiers, repeated until every verifier passes or a limit is hit ([ADR 0119](../decisions/0119-verification-loop-workflows.md), [research](../research/verification-loops/README.md)).

```
workflows/verify-change/
  WORKFLOW.md     kind: verification-loop, max_iterations: 3, on_exhausted: escalate, budget_usd: 8
  make.md         agent: builder,  role: maker,                      criteria: criteria.md
  run-checks.md   agent: verifier, role: verifier, check: executable, criteria: criteria.md
  review.md       agent: reviewer, role: verifier, check: model,      criteria: criteria.md
  criteria.md     no role: the criteria every task gets, unchanged
  finish.md       no role: the report
```

- `WORKFLOW.md` keys: `max_iterations` (1–5, default 3), `on_exhausted` (`escalate`, the default: ask the caller or the human to accept, run one more iteration or stop; `fail`; `accept-with-findings`), `budget_usd` (all the loop's tasks together), `protected_paths` (paths or globs the maker must not change; a change to one is a blocking finding).
- Root files: `role: maker | verifier`, `check: model | executable` (verifiers; `executable` runs commands and judges by exit code), `criteria: <file of the workflow>`. Exactly one maker, at least one verifier, each with an `agent`; a verifier is never the maker's agent.
- The router adds **How to run this loop**: the maker task, then every verifier at once as fresh tasks with only the artifact and the criteria, the verdict format, pass when all pass, only blocking findings go back, stop when the same blocking findings come back twice, and what to do at the limit.
- Every task's first line is `Workflow: <name>, file: <path>, iteration: <n>/<N>`. A verifier's result starts with `Verdict: pass`, `Verdict: fail` or `Verdict: unknown`, then one finding per line, `- [blocking] <where> — <what> (<criterion>)` or `- [minor] …`. The `verifier` agent's `verdict` skill writes exactly this.
- The page draws the loop and, for each run, the iteration (`2/3`), a verdict chip per verifier, the blocking findings sent back (new, fixed, still there) and the outcome (passed, accepted with findings, out of iterations, no progress, asking you, failed). It is all read from the run's subtasks: `kindView` in `GET /api/workflows/:name`.

## Adaptive workflows

`kind: adaptive` ([ADR 0120](../decisions/0120-adaptive-workflows.md)): a planner looks at the task and composes a plan sized to it from the workflow's **step library**, instead of the lead walking every file. A one-word fix can be one step; a change across many areas can be a scout and research side by side, a spec, a build, then a review and a UI check side by side.

```yaml
# WORKFLOW.md
kind: adaptive
planner: planner        # the agent that plans; without it the lead plans
max_steps: 8            # 1-30, default 10
approval: above-size    # always (default) | above-size | never
approve_above: small    # with above-size: larger sizes need approval
sizes: [trivial, small, medium, large]   # the default, smallest first
review_from: small      # from this size on, every writes step needs a checks step after it
```

```yaml
# build.md: a step template is a file with when:
name: build
description: The builder writes tests first, then the change
when: the task changes code
agent: builder          # the default agent of steps made from it
cost: high              # low | medium | high
writes: true            # it changes code; checks: true for a step that checks another's work
```

Files without `when:` (`plan.md`, `templates/`, `protocols/`) are reference for the lead. The router lists the library under `## Step library` and says how to run the workflow.

**A plan** is stored per run task (the lead's task), with every version and the reason it replaced the last. Each step is `{ id, template, title, agent?, depends_on, gate?, acceptance }`. Before it is stored it is checked, all problems at once: size in `sizes`, at most `max_steps` steps, unique ids, templates from the library, agents that exist, `depends_on` naming other steps with no cycle, the `review_from` rule, and for a revision a `reason` and every done or running step kept as it was.

**Tools**, offered to the agents that read an adaptive workflow and gated by `adaptive_workflow/2`:

- `get_plan(workflow, task_id?)`: the plan with each step's status and what runs now.
- `set_plan(workflow, size, rationale, risks?, steps, reason?, task_id?)`: a new plan or a new version. The run is the caller's own task, or its parent when the caller is the workflow's `planner`; `task_id` may name the caller's task or one above it.
- `update_plan(workflow, step, status, note?)` or `update_plan(workflow, approval: approved | rejected, note?)`.

**Approval** follows the policy: a plan that needs it waits as `pending` until the lead records the caller's answer, and nothing new starts meanwhile. A revision of an approved plan stays approved when it adds no agent, no human gate and no larger size.

**Step status** comes on its own from subtasks whose first line is `Workflow: <name>, step: <id>` (running, done, failed); `update_plan` marks steps `skipped` or overrides, and the newer of the two wins.

**On the page**, the workflow's Steps section shows each run's plan (size, approval, progress, what runs now, rationale, risks, steps grouped by stage with parallel steps side by side, and the revisions with their reasons), then the library. `GET /api/workflows/:name` carries it as `kindView` (`settings`, `library`, `plans`), and `GET /api/tasks/:id/plan` returns one run's plan.

**From the terminal**, `pnpm cli plan <task_id>` prints the same plan: workflow, version, size, approval and rationale, each step with its status, agent and `depends_on`, and the revisions with their reasons (`--json` prints the route's JSON). A task with no plan prints `no plan for <task_id>` and exits 1.

`workflows/adaptive-change/` is the example: team `dev` has it beside `dev-change`, the `planner` agent plans it with its `plan-sizing` skill, and its templates hand steps to `scout`, `researcher`, `architect`, `builder`, `debugger`, `reviewer` and `ux-evaluator`.
