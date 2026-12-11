# 0137. Tasks as a feature module (sub-phase 8a: agent task tools)

- Status: accepted
- Date: 2026-12-11

## Context

Phase 8 of the feature modules plan (ADR 0128) moves tasks into `src/features/tasks/`. It is split in three: 8a the agent task tools and their delegation guards, 8b `/mcp/external`, 8c the `/api/tasks` routes and the task CLI. This ADR covers 8a.

Before 8a, `create_task`, `update_task`, `reply_task`, `cancel_task`, `get_task` and `list_tasks` were core tools. Their specs were in `TOOL_SPECS` and their parsing in `toAction` (`src/tools.ts`). Their guards and gate facts were in the core `guards` step (`src/chain/core-steps.ts`), with `team:<id>` resolved in the core `resolve` step. Their terms were in `actionTerm` (`src/prolog/facts.ts`) and their effects in `legacyExecute`.

`test/features/tasks-golden.json` was recorded from that code first, with `pnpm golden:record`. It has nine cases:
- the tool list and its order, native and agentbus;
- each tool on both paths, including `create_task` to `team:<id>` and with a workspace;
- bad arguments to each tool;
- every guard denial on both paths: depth, cycle, open tasks in one turn and across turns, parent budget, `accepts_tasks_from`, `update_task` outside a task, self, a missing task and a bad workspace;
- a child's budget after its open siblings' holds;
- `max_concurrent_tasks`;
- reply and cancel down a three-level tree (`below` and `other`);
- the cancel cascade;
- an outside caller through `task-service`, with its gate terms and audit rows.

The move leaves it unchanged, and leaves every other `*golden*.json` unchanged too.

## Decision

`tasks` is `defineFeature({ id: "tasks", tools: TASK_TOOLS })`, registered **first**: `FEATURES = [tasks, workflows, plans, memory, feedback, questions, approvals]`. That way agents still see `send_message`, the six task tools, then the other feature tools.

```
src/features/tasks/
  index.ts    defineFeature; what stays core and why
  specs.ts    the six ToolSpecs, verbatim, in order
  action.ts   toTaskAction (same error texts), asTask, taskTerm
  guards.ts   prepareTask, taskGateFacts
  execute.ts  executeTask: the six effects, verbatim
  tool.ts     TASK_TOOLS: one FeatureTool per spec, kind = call name
```

- **Action types stay core.** The task variants of `Action` stay in `src/types.ts`, because `task-service.ts`, `address.ts`, `tasks.ts` and `task-guards.ts` build or read them. `toTaskAction` casts them to `FeatureAction`, and `asTask` casts them back. Phases 2–7 deleted their variants. This phase is the exception.
- **Guards in `prepare`, in the old order.** The order is:
  1. `resolveAction` (`team:<id>` becomes its lead);
  2. `taskActionError`;
  3. `get_task` on a missing task;
  4. `withTaskWorkspace` for a create.

  `facts` gives `taskFacts`, plus this turn's queued creates, for `create_task`, and `{ relation }` for reply, cancel and get. The core `guards` step keeps only the skip for code and capability tools and the feature dispatch.
- **Contract growth.**
  - Q1: `FeatureTool.prepare` may return `team`. `featureGuards` puts it in `state.team`, not in the action, so the gate's `team`, the `via` text and the create op's `team` are as before, and audit args stay as called.
  - Q2: `FeatureTool.execute` gets a fourth argument, the chain state's `team` and `facts`. The child's budget is `newTaskBudget(…, facts)`.
- **One gate term for every path.** `actionTerm` takes a task action's term from `registry.terms`, and that includes the plain `Action`s `task-service` builds for outside callers and HTTP. So `taskTerm` is the only task term.
- **Effect allow-list.** `test/chain/pep-coverage.test.ts` allows effect writes (`taskOps.push(` and the like) only in listed files. `src/features/tasks/execute.ts` now queues task ops, so it is added to `EFFECT_WRITERS` as "the task tools' effect, called only by core:execute". No other line of that test changed. The claim is kept true by `test/features/tasks-effect-reach.test.ts`:
  - a static scan of `src/` finds `execute.ts` imported only by `src/features/tasks/tool.ts`;
  - `tool.ts` calls `executeTask` only inside a tool's `execute`;
  - each registered task tool's `execute` is that one.

  Core `execute` is the only caller of `FeatureTool.execute`, and it runs only after the gate allows. We chose this over a core queueing helper, which would weaken what the check means, and over keeping the effect under `src/chain/`, which would split the feature.

## Kept in core

- The task store, the `task:` thread helpers, `task-service.ts`, `task-guards.ts`, `tasks.ts` (`taskActionError`, `taskRelation`, `replyVia`, `applyTaskOps`, `cancelSubtasks`), `task-views.ts`, `task-feed.ts`, the watchdog and timeouts, the cascades, notices and subscriptions. Core reads all of them, and the feature imports them.
- The frontmatter keys `accepts_tasks_from`, `max_budget_usd` and `max_concurrent_tasks`, and the `accepts_tasks_from/2` fact (Q3).
- `send_message`, which stays in `TOOL_SPECS`, `toAction` and `legacyExecute`.

## Consequences

`isFeatureAction` is now true for the six task kinds everywhere:
- `core-steps.ts` `resolve`: no change, because task calls are found by name in the registry first.
- `guards`: task tools go to `featureGuards`.
- `execute`: task tools run `tool.execute`.
- `actionTerm`: task kinds take `taskTerm`, including outside callers'.

A `get_task` whose task vanished between the guard and the effect now returns its error with the decision attached. Before, it returned the error with no decision. `prepare` stops a missing task first, so this path cannot be reached. `test/features/registry.test.ts` lists seven features and the six task tools first.
