# 0135. Workflows as a feature module

- Status: accepted
- Date: 2026-12-11

## Context

Phase 6 of the feature modules plan (ADR 0128) moves what agents and the human see of workflows (ADR 0108) into `src/features/workflows/`. Before the move, `read_workflow` was a core tool (`TOOL_SPECS`, `toAction`, `actionTerm`, the `Action` union, `legacyExecute` and `src/workflow-tool.ts`), `systemMessage` added `spec.workflowContext` itself, `pnpm cli workflows` was in `src/cli/workflows-command.ts` with its own case and usage line in `main.ts`, and `/api/workflows` was in `src/server/workflows-route.ts`, mounted directly by `app.ts`.

`test/features/workflows-golden.json` was recorded from that code first, with `pnpm golden:record`. It covers `read_workflow` on the native path with the real gate for a sequence (router, file, sub-workflow and their errors), a verification loop and an adaptive workflow; the deny text, decision and audit row for an agent that does not own the workflow; bad arguments; the system message at load and in a turn and the tool order for an owner, a lead with team workflows (adaptive), a member and an agent without workflows; `pnpm cli workflows` with and without `--json` for good, broken and unresolved folders, and the full usage text; and `GET /api/workflows` and `/api/workflows/:name` JSON. It is unchanged by the move, as are the other `*golden*.json` files.

## Decision

`workflows` is one `defineFeature({ id: "workflows", tools, context, cli, routes })`, registered first: `FEATURES = [workflows, memory, feedback, questions, approvals]`.

**The workflow library stays core; the feature takes the agent-facing surfaces.** `workflow-{load,resolve,router,list,runs,title}.ts` and `workflow-kinds/` are read by core code that no slot serves: `store/threads.ts` (titles), `tasks-route` and `threads-route` (`RunReader`), `app.ts` and `agent-route.ts` (a `workflows` key at a fixed JSON position), `teams-route`, `Agent.load` and the plan code. Moving them would make core import `src/features/*`, which phase 9 forbids, or need about four view slots. ADR 0133 and 0134 split the same way: shared logic stays core and the feature calls it.

```
src/features/workflows/
  index.ts  defineFeature({ id: "workflows", tools, context, cli, routes })
  tool.ts   read_workflow: spec, toAction, term, execute
  cli.ts    pnpm cli workflows [--json]
  route.ts  GET /api/workflows and /api/workflows/:name
```

- **Tool.** `read_workflow` is a `FeatureTool` with no `offered`, since every agent has it. Same description, schema, argument checks, error texts and term (`[read_workflow, Workflow]`). `execute` calls core `workflowAt`, `renderRouter` and `readWorkflowFile`. It left the `Action` union, `TOOL_SPECS`, `toAction`, `actionTerm` and `legacyExecute`; `workflow-tool.ts` is gone.
- **Order.** First in `FEATURES`, because the `## Workflows` block came before `## Memory` and `read_workflow` before the memory tools.
- **Prompt.** `context: (spec) => spec.workflowContext ?? ""`. `featureContext` joins sections with `"\n\n"`, as `systemMessage` does, so the bytes and position are the same. `Agent.load` still builds the block with the core library, so a broken folder still fails the load. The slot reads only `spec`, so `withTurnContext` gives the same bytes each turn.
- **Tool order (interim).** The plan tools followed `read_workflow`, the last core tool. `agentToolSpecs` now puts them right after the `workflows` feature's tools. Phase 7 removes this.
- **CLI (interim).** The usage line stays between `teams` and `plan`: `featureUsage({ only: ["workflows"] })` after `teams`, `featureUsage({ except: ["workflows"] })` where it was called before. `cli.ts` reads `ctx.json`. Phase 7 removes this.
- **Route.** `route.ts` is the old `workflows-route.ts`, mounted by the registry loop in `app.ts`, which passes `agentsDir` and `store`. The page's types (`web/src/wire.ts`) import from the new path; nothing else in `web/` changed.

## Kept in core

- The library (`workflow-*.ts`, `workflow-kinds/`).
- The `agent.md` `workflows:` key (`agent-config/fields.ts`, `frontmatter.ts`). Core load needs it, `FieldSpec` cannot hold its name check and error text, and the `team.md` key stays in `teams.ts`.
- The `own_workflow/2` and `adaptive_workflow/2` facts. The `facts()` slot would move them up to the feature facts and reorder `rules.facts` in `GET /api/agents/:id`.
- `AgentSpec.workflows`, `workflowContext` and `WorkflowDef`.

## Answers to the open questions

- **Q1. Move the library too?** No: it stays in core, with `workflow-kinds/`.
- **Q2. A `FieldSpec.check` slot, so the `agent.md` key moves with its error text?** No.
- **Q3. A usage-position or tool-order slot instead of the two interims?** No: the two interims, which phase 7 removes.

## Phase 7

`plans` is `defineFeature({ id: "plans", dependsOn: ["workflows"], ... })`, registered right after `workflows`. It imports only the core library, never `src/features/workflows/`. `dependsOn` records that plans need resolved workflows and fixes the order. With that order, phase 7 deletes both interims and calls `featureUsage()` once, after `teams`.

## Consequences

`src/context.ts` and `src/chain/legacy-execute.ts` no longer mention workflows. Outside `src/features/workflows/`, `git grep -il workflow src` lists the library, load and spec (`agent.ts`, `agent-config/fields.ts`, `frontmatter.ts`, `types.ts`), teams (`teams.ts`, `team-context.ts`), `prolog/facts.ts` (facts, plan term), the interims (`tools.ts`, `cli/main.ts`), the phase 7 plan code, the core views and the registry's import. `test/workflows.test.ts` calls the feature's `readWorkflow`; `test/features/registry.test.ts` lists the fifth feature and its tool.
