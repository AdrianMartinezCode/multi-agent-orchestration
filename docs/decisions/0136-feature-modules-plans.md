# 0136. Plans as a feature module

- Status: accepted
- Date: 2026-12-11

## Context

Phase 7 of the feature modules plan (ADR 0128) moves the plans of adaptive workflow runs (ADR 0120) into `src/features/plans/`. Before the move, `get_plan`, `set_plan` and `update_plan` were core tools: their specs and `toPlanAction` in `src/adaptive/plan-tools.ts`, a branch in `toAction`, `PLAN_TOOL_NAMES` in `agent-code.ts`, the `plan` variant of the `Action` union, a `case "plan"` in `actionTerm` and a branch in `legacyExecute`. The plan checks were in `src/adaptive/plan.ts`, the three plan tables in the core `SCHEMA` (version 16), `pnpm cli plan` in `src/cli/plan-command.ts` with its own case and usage line in `main.ts`, and `GET /api/tasks/:id/plan` in `src/server/plan-route.ts`, mounted directly by `app.ts`. Phase 6 (ADR 0135) also left two interims for this phase: the plan tools placed after the `workflows` feature's tools in `agentToolSpecs`, and `featureUsage({ only, except })` in `main.ts`.

`test/features/plans-golden.json` was recorded from that code first, with `pnpm golden:record`. It covers the plan tools on the native path with the real gate: `get_plan` before and after a plan, a valid plan, each failed check (unknown template, unknown agent, missing dependency, cycle, over `max_steps`, bad size, all at once, bad shape), an unchanged plan, step status and approval (approved, rejected) and their errors, a revision without and with `reason`, a planner planning its caller's run, a task outside the caller's chain, bad arguments, and the deny for an agent whose workflows are not adaptive and for one with no workflows. It also records who is offered the tools and the full tool order (an agent with no workflows is not offered them), the same calls over the agentbus MCP endpoint, `pnpm cli plan` text and `--json` with `no plan for` and the usage error, the plan API JSON (200, 404, a broken workflow folder, 401), and the schema version with the plan tables read from `sqlite_master` by name. It is unchanged by the move, as are the other `*golden*.json` files.

## Decision

`plans` is one `defineFeature({ id: "plans", tools, migrations, cli, routes, dependsOn: ["workflows"] })`, registered right after `workflows`: `FEATURES = [workflows, plans, memory, feedback, questions, approvals]`. It imports only the core workflow library, never `src/features/workflows/`.

```
src/features/plans/
  index.ts      defineFeature({ id: "plans", ... })
  tool.ts       get_plan, set_plan, update_plan: specs, toAction, term, execute
  check.ts      readDraft, findCycle, checkPlan, approvalFor
  migration.ts  version 16: plans, plan_revisions, plan_steps
  cli.ts        pnpm cli plan <task_id> [--json]
  route.ts      GET /api/tasks/:id/plan
```

- **Tools.** Three `FeatureTool`s of kind `plan`, with the same descriptions, schemas, argument checks, error texts and term (`[plan, Op, Workflow]`). `offered` is `spec.workflows?.some(adaptive) === true`: the registry offers a tool unless `offered` returns `false`, so a bare `?.some` would offer the tools to an agent with no workflows. `toAction` still parses a call from any agent, so the gate denies it with `adaptive_workflow/2`. `execute` calls `runPlanTool` with the store, spec and thread `legacyExecute` passed. The action keeps its keys and their order, so audit rows and approval labels are the same.
- **Order.** Right after `workflows`, so the plan tools follow `read_workflow` and come before the memory tools, as before. The tool-order interim in `tools.ts` is gone: `agentToolSpecs` is `[...TOOL_SPECS, ...offered, ...modelTools]`.
- **Migration.** The three `CREATE` statements and the index moved verbatim, since `sqlite_master.sql` keeps their text. `CORE_SCHEMA_VERSION` is 15; `schemaVersion()` stays 17. The plan tables are now created after the core tables, so their rowid order in `sqlite_master` changes; nothing lists tables by rowid (`store/browse.ts` has a fixed list).
- **CLI.** `featureUsage()` loses its `pick` parameter and is called once, after `teams`; with `plans` second the usage text is the same. `plan` needs an exit code and a bare stderr line, which the slot could not give (see Q1).
- **Route.** `route.ts` is the old `plan-route.ts`, mounted by the registry loop in `app.ts` after `taskRoutes`. No task route matches `/api/tasks/:id/plan`.

## Kept in core

- `src/adaptive/settings.ts` and `src/adaptive/plan-view.ts`: `workflow-kinds/adaptive.ts` reads them to check an adaptive folder at load and to build `kindView.plans`. `stepAgent` moved from `plan.ts` into `plan-view.ts`, its one core caller. `src/adaptive/plan.ts` and `plan-tools.ts` are gone.
- The plans store (`store/plans.ts`, `Store.plans`, `sqlite-store.ts`, `store/types.ts`), the `plan.updated` task event and the db browser's table list: stores stay core (ADR 0130), and `workflow-runs.ts` and `workflow-kinds/types.ts` read `Store.plans`.
- The `adaptive_workflow/2` fact and the `.pl` rules that match `[plan, Op, Workflow]` (ADR 0135).

## Answers to the open questions

- **Q1. CLI exit code and stderr.** A feature command's `run` may return a number, its exit code (`main.ts` returns `code ?? 0`), and its context gets `err`, the line written to stderr as is. Throwing would print `error: no plan for X`, and keeping the case in `main.ts` would keep the usage interim.

## Consequences

`tools.ts`, `cli/main.ts`, `chain/legacy-execute.ts`, `agent-code.ts`, `server/app.ts` and `prolog/facts.ts` no longer mention plans, and the `Action` union has no `plan` variant. Outside `src/features/plans/`, `git grep -il plan src` lists the core kept above, `types.ts` (the `WorkflowDef.kind` comment), the registry's import, and memory's unrelated import plan. `test/adaptive-plan.test.ts` and `test/adaptive-tools.test.ts` import from the new paths and cast plan actions to `FeatureAction`; `test/features/registry.test.ts` lists six features and the three plan tools.
