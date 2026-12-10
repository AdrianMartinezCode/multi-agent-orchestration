# 0120. Adaptive workflows: a planner sizes a stored plan from a step library

- Status: accepted
- Date: 2026-12-10

## Context

`dev-change` runs every change through the same five steps. A one-word fix pays for a spec and an approval it does not need; a change across many areas gets one review where it needs a scout, research and a check of the page too. [ADR 0122](0122-workflow-kinds.md) left room for an `adaptive` kind. The research in [docs/research/adaptive-workflows](../research/adaptive-workflows/README.md) (researcher task `t_ab9bad0f`) found: plans with explicit dependencies run independent steps in parallel without another model call (LLMCompiler, HuggingGPT); plans that adapt live in state and are revised at fixed points, keeping finished steps (Magentic-One, LangGraph's replanner); effort should be sized to the task and the simplest setup comes first (Anthropic, OpenAI, Cognition); products ask for approval of a plan before running it, and some users found re-approval after every replan too much (Magentic-UI). No source gives size classes, a versioning scheme or a plan-diff view; those parts below are our own choices.

## Decision

**The kind** (`src/workflow-kinds/adaptive.ts`, settings in `src/adaptive/settings.ts`):

- Root keys of `WORKFLOW.md`: `planner` (an agent id; without it the lead plans), `max_steps` (1 to 30, default 10), `approval` (`always` default, `above-size`, `never`), `approve_above` (a size, required with and only with `above-size`), `sizes` (smallest first, default `trivial, small, medium, large`), `review_from` (a size).
- **The step library** is the files with `when:` (what tasks need the step). They may also carry `cost` (`low | medium | high`), `writes: true` (the step changes code) and `checks: true` (it checks another step's work), besides the common `agent` and `gate`. A file without `when:` (`plan.md`, `templates/`, `protocols/`) is reference, not a step, and may not carry the other three. An adaptive workflow with no template fails to load.
- The router adds a `## Step library` (each template with its agent, cost, tags and when) and five numbered lines on how to run it: plan, approve, run (`Workflow: <name>, step: <id>` as each subtask's first line; ready steps at once), re-plan, report.

**Stored plans** (schema v16, `src/store/plans.ts`, `Store.plans`): `plans` (one row per run task: workflow, current version, approval, approved version, who and why), `plan_revisions` (every version with size, rationale, risks, steps and the reason it replaced the last) and `plan_steps` (explicit step marks, kept across versions). A step is `{ id, template, title, agent?, depends_on, gate?, acceptance }`. The three tables are on the database tab.

**Checking a plan** (`src/adaptive/plan.ts`), in code, before it is stored, every problem at once: the size is one of `sizes`; at most `max_steps` steps; ids are short, unique and lowercase; each template is in the library; each step's agent (its own, else its template's) exists in `agents/`; `depends_on` names other steps and has no cycle (Kahn's algorithm); from `review_from` on, every `writes` step has a `checks` step depending on it, directly or not. A revision needs a `reason` and keeps every done or running step with the same template and agent.

**Approval**: version 1 starts `pending` when the policy needs it for its size, else `not-required`. A revision of an approved plan stays approved (noted "carried from vN") when it adds no agent, no human gate and no larger size; anything else starts `pending` again. While a plan is pending or rejected, its "now" lists only steps already running.

**Step status** is the newer of the step's explicit mark and its newest subtask: a direct subtask of the run whose first line says `step: <id>` (or `file: <template>.md` when one step uses that template) is `running` while open, `done` when completed, `failed` otherwise. Marks set `skipped` or override.

**Tools** (`src/adaptive/plan-tools.ts`): `get_plan`, `set_plan` and `update_plan` (a step's status, or the caller's answer on the plan as `approval`), each with `workflow` and an optional `task_id`. They are offered, natively and over agentbus, only to agents that read an adaptive workflow (`WorkflowDef.kind`). The gate sees `plan(Op, Workflow)` and allows it by `adaptive_workflow/2`, a fact for each adaptive workflow an agent reads (`rules/gate.pl`). The tool then picks the run: `task_id` when it is the caller's task or above it; by default the caller's own task, or its parent when the caller is the workflow's `planner`. A plan is written at once, not at the turn's commit, so the planner hears what is wrong in the same turn; storing the same version twice changes nothing, so a replayed turn is harmless. Each write appends `plan.updated` to the run's task events.

**The planner is its own agent in team `dev`**, not the lead: triage needs a look at the repo (read-only Bash, `repo_outline`), which the lead may not do, and a separate context keeps the plan's reasoning out of the lead's. `agents/planner` (claude-sdk, sonnet, `accepts_tasks_from: [lead]`, $1) has the `plan-sizing` skill and restrict rules: no edits, no tasks, no `update_plan` (the lead records progress and approval). The lead's own rule now lets it task the planner and the library's agents (planner, scout, debugger, researcher, ux-evaluator) besides architect, builder and reviewer.

**`workflows/adaptive-change/`** (team `dev`, beside `dev-change`): `plan.md`, templates `scout`, `research`, `spec` (gate), `build`, `debug`, `review`, `ui-check`, a task-input template and protocols `retry` and `replan` (fail twice, rejected twice, a result that changes later steps, about 80% of the budget). `approval: above-size` with `approve_above: small`; `review_from: small`. The builder stays the only writer: writing steps run one after another, reading and checking steps may run side by side.

**Read API and page**: `kindView` of `GET /api/workflows/:name` is `{ settings, library, plans }`, each plan with its steps' status, dependency level, the current steps, done/total and each revision's added and dropped step ids; `GET /api/tasks/:id/plan` returns one plan (404 without). The adaptive panel draws each run's plan (size, approval, progress bar, a "now" line, rationale, risks, steps grouped into stages by dependency level with parallel steps side by side, revisions v1 → v2 with reasons) and then the library. The detail already refreshes every 5 seconds, so plans follow the run. `pnpm sandbox:demo` seeds three runs (trivial done, medium on v2, large waiting for approval).

Rejected: one fixed plan per size in the frontmatter (it would be `dev-change` four times; the research favours composing from templates); writing plans to `plan.vN.json` files as the report suggested (runs live in the database, and the page and tools read them there); plan writes held until the turn commits like task ops (the planner could not see validation errors in the same turn); a DAG drawing (no source shows one helps; stages carry the same information and fit a phone); a progress ledger with a stall counter, per-step `max_attempts` and step `inputs` references (not needed for the first runs; the replan protocol covers the triggers in words).

## Consequences

- The plan lives in the store, so the page, `get_plan` and the tools agree, and a revision's reason stays with it.
- The lead runs adaptive runs by itself; nothing in the server schedules plan steps. Parallel stages are as parallel as the lead's `max_concurrent_tasks` (2) and open-task limit allow.
- The runs table's step chip still comes from ADR 0115's rule (root files by agent), so for an adaptive run it can read `build 2/8` against library files rather than plan steps; the plan card is the truthful view. Giving kinds a say in run rows is a later change to the shared run reader.
- Approval is recorded by the lead from its caller's answer, as `dev-change` does; the page cannot approve a plan yet.
- A real run of `adaptive-change` is pending.
