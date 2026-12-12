# File map: every `src/` file to its layer

From the code on 2026-12-12 (`bbff6ee`, 209 files). **Split** means the file holds two layers and is cut in the phase named; the parts are listed. A folder row covers every file in it unless a later row names one.

## Root files

| File | Target | Phase | Note |
| --- | --- | --- | --- |
| `act.ts` | `core/app/act.ts` | 4 | |
| `address.ts` | split: parse → `core/domain/address.ts`; team lookup via `Definitions` | 4, 6 | done (6) |
| `agent-code.ts` | split: `defineAgent`, `AgentTool` → `sdk/agent.ts`; loader → `adapters/definitions/agent-code.ts` | 6 | done (6): `sdk/agent.ts` re-exports the public types held in `core/domain/agent-code.ts`; public path for 15 agent packages |
| `agent.ts` | split: `Agent`, spec → `core/domain/agent.ts`; `loadSpecs`/`loadAgents` → `adapters/definitions/agents.ts` | 6 | done (6) |
| `approvals.ts` | `core/app/approvals.ts` | 4 | done; the grant key is injected (`ActionKey`, `SettleDeps`), so no adapter import (6) |
| `cancel.ts` | `core/app/cancel.ts` | 4 | |
| `cli.ts` | `main/cli.ts` | 3 | `package.json` scripts |
| `clock.ts` | `Clock` → `ports/clock.ts`; `systemClock` → `adapters/system/clock.ts` | 2, 5 | gains `sleep`, `every` |
| `code-runner.ts` | `core/app/runners/code.ts` | 4 | `crypto` → `Ids` (5) |
| `code-tool.ts` | `core/app/code-tool.ts` | 4 | |
| `commit.ts` | `core/app/commit.ts` | 4 | |
| `context.ts` | `core/app/context.ts` | 4 | done (5b): the capability prompt comes in as a text argument from `CapabilityHost.prompt` |
| `dismiss.ts` | `core/app/dismiss.ts` | 4 | |
| `dispatcher.ts` | `core/app/dispatcher.ts` | 4 | timers → `Clock` (5) |
| `events.ts` | split: event types → `core/domain/events.ts`; `EventPublisher` → `ports/events.ts`; `EventBus` → `adapters/memory/event-bus.ts` | 5 | done (5b): core and adapters take `EventPublisher` |
| `fake-model.ts` | `adapters/fake/fake-model.ts` | 3 | tests and scripts |
| `frontmatter.ts` | `adapters/definitions/frontmatter.ts` | 6 | done (6); `yaml` |
| `gate.ts` | `Gate`, `GateInput` → `ports/gate.ts`; `describeDecision` → `core/domain/gate.ts` | 1, 2 | drop import of `features/types.ts` |
| `graph.ts` | `core/app/queries/graph.ts` | 4 | |
| `instance-metrics.ts` | `core/app/queries/instance-metrics.ts` | 4 | |
| `loop.ts` | `core/app/loop.ts` | 4 | |
| `memory-root.ts` | `adapters/definitions/memory-root.ts` | 6 | done (6) |
| `metrics.ts` | `core/domain/metrics.ts` | 5 | `Date.now`, `setTimeout` → `Clock` |
| `model.ts` | `ModelAdapter` → `ports/model.ts`; `createModel` → `main/create-model.ts` | 2, 5 | done; the file keeps only re-exports of the models config (done in 6), removed in phase 10 |
| `notices.ts` | `core/app/notices.ts` | 4 | timers → `Clock` (5) |
| `openai-model.ts` | `adapters/openai/openai-model.ts` | 3 | |
| `post.ts` | `core/app/post.ts` | 4 | done: `fs` agent check → `Definitions.hasAgent` (6), `randomUUID` → `Ids` (5) |
| `prompt-files.ts` | `adapters/definitions/prompt-files.ts` | 6 | done (6); the naming is `core/domain/prompt-files.ts` |
| `runner.ts` | `AgentRunner` → `ports/runner.ts`; `releaseOrCancelled` → `core/app/runners/release.ts` | 1 | |
| `self-update.ts` | `adapters/system/self-update.ts` | 5 | done (5b); core never called it, only `main/run.ts` and `agents/ops`, so no `ProcessHost` port yet |
| `server-lock.ts` | `adapters/system/server-lock.ts` | 5 | done (5b); only `main/run.ts` calls it |
| `skill-files.ts` | `adapters/definitions/skills.ts` | 6 | done (6); the naming is `core/domain/skills.ts` |
| `steps.ts` | `core/domain/steps.ts` | 1 | |
| `store.ts` | deleted (barrel); importers name the port | 2 | 104 importers |
| `subagent-files.ts` | `adapters/definitions/subagents.ts` | 6 | done (6) |
| `subagents.ts` | `core/app/queries/subagents.ts` | 4 | |
| `task-feed.ts` | `core/app/task-feed.ts` | 4 | |
| `task-guards.ts` | `core/app/task-guards.ts` | 4 | |
| `task-limits.ts` | `core/domain/task-limits.ts` | 1 | |
| `task-service.ts` | `core/app/task-service.ts` | 4 | timers → `Clock` (5) |
| `task-timeout.ts` | `core/app/task-timeout.ts` | 4 | |
| `task-views.ts` | `core/app/queries/task-views.ts` | 4 | |
| `tasks.ts` | split: task states, `task:<id>` thread ids → `core/domain/task.ts`; operations → `core/app/tasks.ts` | 4 | 564 lines, 60 importers. Done in phase 4; the pure helpers from `store/tasks.ts` (`canMove`, `isFinal`, `taskThread`, `taskIdOf`) are in `core/domain/task.ts` too |
| `team-context.ts` | split: render → `core/app/team-context.ts`; file read → `Definitions` | 6 | done (6) |
| `team-list.ts` | `core/app/queries/team-list.ts` | 4 | |
| `teams.ts` | split: `Team`, validation → `core/domain/team.ts`; load → `adapters/definitions/teams.ts` | 6 | done (6) |
| `thread-context.ts` | `core/app/thread-context.ts` | 4 | |
| `token.ts` | `adapters/system/ids.ts` behind `Ids` | 5 | Done (5a): `sameToken` and `newToken` are on `Ids`; `adapters/sqlite/externals.ts` draws its own token with `node:crypto` |
| `tools.ts` | `core/app/tools.ts` | 4 | |
| `turn.ts` | `core/app/runners/native.ts` | 4 | |
| `turns.ts` | `core/app/turns.ts` | 4 | |
| `types.ts` | split by aggregate → `core/domain/{message,agent-spec,tool,turn,gate,action}.ts` | 1 | 166 importers; drop import of `capabilities/types.ts` |
| `watchdog.ts` | `core/app/watchdog.ts` | 4 | |
| `workflow-list.ts` | split: types → `core/domain/workflows/listing.ts`; reads → `adapters/definitions/workflow-listing.ts` | 6 | done (6) |
| `workflow-load.ts` | `adapters/definitions/workflows.ts` | 6 | done (6) |
| `workflow-resolve.ts` | split: rule → `core/domain/workflows/resolve.ts`; reads → `Definitions` | 6 | done (6) |
| `workflow-router.ts` | split: router text → `core/domain/workflows/router.ts`; reads → `Definitions` | 6 | done (6) |
| `workflow-runs.ts` | `core/app/queries/workflow-runs.ts` | 4 | |
| `workflow-title.ts` | `core/domain/workflows/title.ts` | 1 | |
| `workspace.ts` | `adapters/git/workspace.ts` behind `Workspace` | 5 | done (5b): `ports/workspace.ts` has `taskWorkspace`; `projectPath` and `workspaceRoots` stay adapter functions for `agent.ts` and `swipl/facts.ts` |

## Folders

| File | Target | Phase | Note |
| --- | --- | --- | --- |
| `adaptive/plan-view.ts` | `core/app/queries/plan-view.ts` | 4 | the page imports it → `contract` (9) |
| `adaptive/settings.ts` | `core/domain/workflows/adaptive-settings.ts` | 1 | |
| `agent-config/*` (2) | `core/domain/agent-config/` | 1 | field declarations, pure |
| `agentbus/*` (4) | `adapters/mcp/` | 3 | |
| `capabilities/types.ts` | `ports/capabilities.ts` | 2 | |
| `capabilities/run-tool.ts` | `core/app/capability-tool.ts` | 4 | |
| `capabilities/{registry,session,browser,devserver}.ts` | `adapters/capabilities/` behind `CapabilityHost` | 3, 5 | done (5b): `ports/capabilities.ts` has `CapabilityHost` (`open`, `prompt`) and `CapabilitySession`; `capabilityHost()` in `session.ts`. Done (6): `core/domain/agent-config/fields.ts` takes the capability parser from its caller, so it no longer imports `registry.ts` |
| `chain/*` (5) | `core/app/chain/` | 4 | |
| `claude/*` (10) | `adapters/claude/` | 3 | `worktree.ts` → `adapters/git/` (done, 5b) |
| `cli/stack.ts`, `cli/run.ts` | `main/` | 3 | the composition root |
| `cli/*` (other 11) | `adapters/cli/` | 3 | |
| `features/registry.ts`, `features/context.ts` | stay | | bridge |
| `features/types.ts` | split: core slots stay; `routes`, `migrations`, `cli`, `stores` → `features/adapter-types.ts` | 8 | drops `hono`, `better-sqlite3` |
| `features/<id>/route.ts`, `migration.ts`, `cli.ts` | `features/<id>/adapters/` | 8 | |
| `features/<id>/external.ts` | `features/<id>/adapters/mcp.ts` | 8 | |
| `features/<id>/{tools,tool,act,service,answer,curate,execute,guards,action}.ts` | `features/<id>/app/` | 8 | |
| `features/<id>/{check,specs,external-specs,field,view,render,scope,names}.ts` | `features/<id>/domain/` | 8 | `memory/names.ts` loses `fs`, `crypto` |
| `features/memory/{files,import,view}.ts` | `features/memory/adapters/` behind `MemoryFiles` | 8 | |
| `features/plans/tool.ts` | split: tools → `app`; file reads → `Definitions` | 8 | 391 lines |
| `features/<id>/index.ts` | stays | | the feature's one export |
| `models/{catalog,chain,router}.ts` | `core/app/models/` | 4 | catalog builds adapters through `ModelFactory` (done, 5b) |
| `models/{errors,health}.ts` | `core/domain/models/` | 1 | |
| `models/config.ts` | split: parse → `core/domain/models/config.ts`; read → `adapters/definitions/models.ts` | 6 | done (6) |
| `prolog/*` (6) | `adapters/swipl/` | 3 | `facts.ts` builds Prolog terms, so it is adapter code; `deps.ts` → `main/` |
| `server/*` (13) | `adapters/http/` | 3 | |
| `sources/config.ts` | split: parse → `core/domain/sources.ts`; read → `adapters/definitions/sources.ts` | 6 | done (6) |
| `sources/schedule.ts` | `core/app/schedules.ts` | 4 | |
| `store/types.ts`, sub-store interfaces in `store/*.ts` | `ports/store/` | 2, 7 | one file per entity since 2; the `Store` itself splits into repositories in 7 |
| `store/{sqlite-store,schema,rows,sessions,steps,tasks,approvals,questions,schedules,externals,subscriptions}.ts` | `adapters/sqlite/` | 3 | `newTaskId` stays in `adapters/sqlite/tasks.ts` (`node:crypto`) until `Ids` (5) |
| `store/{browse,log,agent-details,threads,thread-stats,metrics-facts,metrics-rollup}.ts` | `adapters/sqlite/queries/` behind query ports | 3, 7 | |
| `store/metrics-series.ts` | `core/app/queries/metrics-series.ts` | 4 | no SQL |
| `store/feedback.ts` | `features/feedback/{ports,adapters}` | 7 | done: `ports/store.ts`, `adapters/sqlite.ts` |
| `store/plans.ts` | `features/plans/{ports,adapters}` | 7 | done; `core/app/queries/plan-view.ts` stays and imports the plans port |
| `workflow-kinds/{index,types,sequence,adaptive,verification-loop}.ts` | `core/domain/workflows/kinds/` | 1 | |
| `workflow-kinds/verification-loop-runs.ts` | `core/app/queries/verification-loop-runs.ts` | 4 | |

## Outside `src/` that follows

- 580 test imports, 20 in `scripts/`, 15 `agents/*/agent.ts` and `shared/` (`defineAgent`), `.claude/skills/add-agent/templates/agent.ts`, 23 imports in `web/src`, `package.json` scripts: rewritten by `scripts/move-files.ts`.
- Path lists in `test/chain/pep-coverage.test.ts` and `test/core-imports.test.ts`.
- Guides that name `src/` files, `docs/architecture.md`, `CLAUDE.md`.
