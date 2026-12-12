# Plan: full hexagonal architecture and a tidy `src/`

Decision: [ADR 0142](../../decisions/0142-full-hexagonal.md) (proposed). File map: [file-map.md](file-map.md). One PR per phase. Every phase keeps `pnpm check` green and changes no behaviour.

## Requirements

Gathered on 2026-12-12 from the code and the human's answers.

1. **Layers.** `src/core/domain` (pure rules, types), `src/core/app` (use cases, the engine, read models; uses only ports), `src/ports` (interfaces only), `src/adapters/<tech>` (the outside world), `src/features/<id>` (vertical slices, layered inside), `src/main` (composition root and entry), `src/contract` (wire types for the page), `src/sdk` (what `agent.ts` packages import).
2. **Features are layered inside.** `features/<id>/{domain,app,ports,adapters}`; the layer rules apply inside each feature as in core. A feature stays one folder plus one registry line (ADR 0128).
3. **All I/O behind ports**, not only the heavy libraries. Domain and app use no `node:fs`, `node:child_process`, `node:net`, `node:http`, `node:os`, `node:readline`, `node:crypto`, `process.env`, `Date.now()`, `new Date()` with no argument, `setTimeout`/`setInterval` or `node:timers`. `node:path` is allowed (pure string work).
4. **The `Store` is split per entity** (Repository pattern). Core takes only the repositories it uses; feature-owned stores (`feedback`, `plans`) move into their feature behind the feature's own port, so no core port names a feature.
5. **No behaviour change.** Same API responses, tool texts, prompts, schema version (v17), rules and CLI output. The golden files and the existing tests prove it.
6. **Public paths stay working or move in the same PR.** `defineAgent` (15 `agents/*/agent.ts`, `shared/`, the `add-agent` template), `package.json` scripts (`tsx src/cli.ts`), the page's imports, `rules/*.pl`, the `plugin/`.
7. **The page imports only `src/contract/`** (types, no runtime code except pure helpers named there). Its 20-odd imports of server and store files move to it.
8. **Docs follow each phase**: `docs/architecture.md`, the guides that name moved files, `CLAUDE.md`, the `add-agent` skill. Accepted ADRs are not rewritten.

Out of scope (behaviour changes, later ADRs): outbox event log, supervision tree, reconcilers, a workflow engine, `web/src/features/`, splitting the process.

## Layer rules (the test)

`test/layers.test.ts`, shaped like `test/core-imports.test.ts` (static specifiers, allow-list with a reason per entry, stale-entry check). It replaces `core-imports.test.ts` in the last phase.

| Layer | May import | Externals allowed |
| --- | --- | --- |
| `core/domain`, `features/*/domain` | `core/domain`, own feature's `domain` | `node:path` |
| `ports`, `features/*/ports` | `core/domain`, `ports`, own feature's `domain`/`ports` | none |
| `core/app` | `core/domain`, `ports`, `core/app`, the feature bridge (`features/registry.ts`, `features/types.ts`, `features/context.ts`) | `node:path` |
| `features/*/app` | the above plus own feature's layers and `features/<dep>/{domain,ports}` named in `dependsOn` | `node:path` |
| `adapters/<tech>`, `features/*/adapters` | anything except `main` and another adapter group (allow-listed exceptions) | its own libraries |
| `contract` | `core/domain` types | none |
| `sdk` | `core/domain`, `ports`, `contract` | none |
| `main` | everything | everything |
| `web/src` | `src/contract` only | |

Also scanned in domain and app: `process.env`, `Date.now(`, `new Date()`, `setTimeout(`, `setInterval(`, `Math.random(`.

The test starts as a **ratchet**: `test/layers-baseline.json` lists every violation found today; the test fails on a new one and on a baseline entry that no longer occurs. Each phase shrinks the baseline. The last phase empties it and deletes the file.

## Ports

| Port | Today | Adapter |
| --- | --- | --- |
| `MessageQueue` (enqueue, claim, complete, release, fail, recover, history) | part of `Store` | `adapters/sqlite` |
| `SessionRepo`, `AuditLog`, `TurnRepo`, `StepRepo` | part of `Store`, `store/steps.ts` | `adapters/sqlite` |
| `TaskRepo`, `ApprovalRepo`, `QuestionRepo`, `ScheduleRepo`, `ExternalRepo`, `SubscriptionRepo` | `store/*.ts` interfaces | `adapters/sqlite` |
| `ThreadQueries`, `MetricsQueries`, `AgentDetailsQueries`, `DbBrowser`, `LogQueries` | part of `Store`, `store/*` | `adapters/sqlite/queries` |
| `FeedbackRepo`, `PlanRepo` | `store/feedback.ts`, `store/plans.ts` | `features/<id>/adapters` |
| `ModelAdapter`, `ModelFactory` | `model.ts`, `models/catalog.ts` | `adapters/openai`, `adapters/fake` |
| `AgentRunner` | `runner.ts` | `core/app` (native, code), `adapters/claude` (cli, sdk) |
| `Gate`, `Reachability` | `gate.ts`, `prolog/reach.ts` | `adapters/swipl` |
| `Clock` (now, sleep, every) | `clock.ts` (now only) | `adapters/system` |
| `Ids` (uuid, short id, token, hash) | `node:crypto` in 14 files | `adapters/system` |
| `Definitions` (agents, agent code, teams, workflows, skills, subagents, prompt files, models config, event sources) | `agent.ts`, `teams.ts`, `workflow-*.ts`, `*-files.ts`, `models/config.ts`, `sources/config.ts` | `adapters/definitions` (fs + yaml) |
| `EventPublisher` | `EventBus` in `events.ts` (done, 5b) | `adapters/memory` |
| `Workspace` (git worktrees, repo checks) | `workspace.ts`, `claude/worktree.ts` | `adapters/git` |
| `ProcessHost` (spawn, sample, self-update, server lock) | `claude/process.ts`, `claude/sample.ts`, `self-update.ts`, `server-lock.ts` | `adapters/system`, `adapters/claude` |
| `CapabilityHost` | `capabilities/registry.ts`, `session.ts` | `adapters/capabilities` (playwright, devserver) |
| `Env` (config values the app reads) | `process.env` in 13 files | `main` |
| `MemoryFiles` | `features/memory/files.ts` | `features/memory/adapters` |

## Feature contract split

`features/types.ts` imports `hono` and `better-sqlite3` today. It splits in two:

- **Core slots** (`features/types.ts`): `tools`, `interceptors`, `frontmatter`, `facts`, `context`, `external`, `dependsOn`. Imported by core.
- **Adapter slots** (`features/adapter-types.ts`): `routes` (hono), `migrations` (sqlite), `cli`, `stores` (the factory that builds the feature's repo from the database). Read only by `adapters/http`, `adapters/sqlite`, `adapters/cli` and `main`, through a second lookup in the registry that core never calls.

## Patterns

Applied where the code already has the problem, nowhere else:

- **Repository**: the `Store` split (phase 7).
- **Ports and adapters**: every I/O edge above.
- **Composition root**: `main/stack.ts` builds every adapter and hands ports in; nothing else constructs an adapter.
- **Abstract factory**: `ModelFactory`, so the model catalog (app) never constructs the OpenAI client.
- **Strategy** (runners) and **chain of responsibility** (tool calls) already exist; they move, they do not change.

## Process per phase

Each phase is one task to `team:dev` with `workflow: adaptive-change`, from this session as the outside caller:

1. The brief: this plan's phase text, the file-map rows it moves, the requirements and rules above, "no behaviour change", "use `scripts/move-files.ts` for moves".
2. The planner sizes it; the lead brings the plan for approval.
3. **Golden first** where the phase changes code shape (phases 1, 5, 6, 7, 8): record the golden file in its own commit before the change. Pure-move phases rely on `tsc`, the existing tests and the golden files already there.
4. Review (reviewer, plus verifier for the shape-changing phases).
5. The human checks; then "Ops ships it".

Watch-outs: `pnpm golden:record <file>` records only the files named, then `pnpm format` (ADR 0141); the three page tests can still flake, rerun once before believing a failure; the wake hook can miss notices, so this session keeps its own background watch on open tasks; parallel sessions take the same ADR number (check `origin/main`); moving a file must also update the path lists in `test/chain/pep-coverage.test.ts`, `test/core-imports.test.ts` and `test/layers-baseline.json`.

## Phases

- [x] **0. Ground.** ADR 0142. `scripts/move-files.ts`: takes `old → new` pairs, runs `git mv`, rewrites every relative specifier in `src/`, `test/`, `scripts/`, `agents/`, `shared/`, `web/src/`, `.claude/skills/`, and the path strings in the guard tests; refuses when a target exists. `test/layers.test.ts` with its baseline (ratchet). Empty folders' READMEs are not added; folders appear when files move. *Built:* `pnpm move-files [--dry-run] old=new [pairs.json]` (a `.ts` extension spec only; path strings in `test/*.ts` and `package.json`; changes stay unstaged); `pnpm layers:record` rewrites `test/layers-baseline.json` after a move (entries: `unplaced:`, `import:`, `external:`, `call:`, `web:`). The bridge files and each `features/<id>/index.ts` count as placed with no rule; an app file may import its own feature's `domain`, `ports` and `app`, never its `adapters`. The baseline starts with every `src/` file as `unplaced` and the page's imports of server files.
- [x] **1. Shared kernel.** `types.ts` splits by aggregate into `core/domain/` (message, agent spec, tool, turn, gate decision, task). Fix the three leaks: `types.ts → capabilities/types.ts`, `gate.ts → features/types.ts`, `runner.ts`'s `releaseOrCancelled` (to `core/app`). Pure-domain files move: `steps`, `task-limits`, `workflow-title`, `agent-config/*`, `workflow-kinds` definitions, `adaptive/settings`, `models/errors`, `models/health`. Golden: none needed beyond types; `tsc` proves it. *Built:* `core/domain/{message,agent-spec,tool,turn,gate,action}.ts` behind one barrel, `core/domain/types.ts` (`export type *`), which the ~170 importers still use. *Open choice:* point importers at the aggregate files and delete the barrel, or keep it; decide in phase 10. `CapabilityUse` and `FeatureAction` moved into the domain (re-exported by `capabilities/types.ts` and `features/types.ts`); `describeDecision` is in `core/domain/gate.ts`; `AgentConfigError` moved to `core/domain/agent-config/errors.ts`, which broke the kinds-index import cycle. There was no `task` aggregate file yet; phase 4 added `core/domain/task.ts` (states, transitions, `task:<id>` thread ids) and moved the operations to `core/app/tasks.ts`.
- [x] **2. Ports extracted.** Interfaces only into `src/ports/`: store sub-store interfaces as they are, `ModelAdapter`, `AgentRunner`, `Gate`, `Clock`, capability types. Implementations stay. Pure move. *Built:* `src/ports/{store/*,model,runner,gate,clock,capabilities}.ts`; `store.ts` barrel deleted, importers name the port; `allOf<T>()` in `store/rows.ts` keeps each runtime list equal to its hand-typed union; the baseline gains only `ports/runner.ts -> agent.ts`. *Store part built:* `Store` and its row types are in `ports/store/store.ts`; each sub-store interface and the data types it names are in `ports/store/<entity>.ts` (`task`, `approval`, `question`, `schedule`, `external`, `subscription`, `step`, `plan`, `feedback`, `session`, `thread`, `metrics`, `browse`, `agent-activity`). `src/store.ts` (the barrel) is deleted and importers name the port file, or `store/sqlite-store.ts` where they construct `SqliteStore`. Rules used: (1) a pure-data type goes to `core/domain/` only if phase 1 already created a place for it, otherwise it lives in `ports/store/<entity>.ts` next to its interface (no task aggregate exists in the domain yet, so `Task`, `TaskEvent`, `Caller` are in `ports/store/task.ts`); (2) a port file holds types only, so a literal list that is also a runtime value (`TASK_STATES`, `RATINGS`, `STEP_STATUSES`, `DB_TABLES`, ...) stays beside the SQLite class, written `as const satisfies readonly T[]` against the union the port declares; (3) pure helpers (`canMove`, `isFinal`, `taskThread`, `newTaskId`) stay in `store/tasks.ts` until phase 4 (done: all but `newTaskId` now live in `core/domain/task.ts`; `newTaskId` stays in `adapters/sqlite/tasks.ts` because it uses `node:crypto`, until the `Ids` port in phase 5). `ports/store/{store,agent-activity,thread}.ts` still import `src/metrics.ts` for `TurnMetrics` (baseline entries until phase 5 moves it into the domain).
- [x] **3. Technology adapters move.** `store/*` → `adapters/sqlite/`, `prolog/*` → `adapters/swipl/`, `openai-model` → `adapters/openai/`, `fake-model` → `adapters/fake/`, `claude/*` → `adapters/claude/`, `server/*` → `adapters/http/`, `agentbus/*` → `adapters/mcp/`, `capabilities/*` → `adapters/capabilities/`, `cli/*` → `adapters/cli/`, `cli.ts`, `cli/stack.ts`, `cli/run.ts` → `main/`. `package.json` scripts follow. Pure move. *Built:* `store/metrics-series.ts` and `capabilities/run-tool.ts` stayed for phase 4 (now `core/app/queries/metrics-series.ts` and `core/app/capability-tool.ts`); `prolog/deps.ts` is `main/deps.ts`. `store/feedback.ts` and `store/plans.ts` moved to `adapters/sqlite/` now (as the phase 3 line says) and move again into their features in phase 7, though `file-map.md` gives them their own phase 7 rows. `src/cli.ts` stays as a one-line `import "./main/cli.ts"`: `package.json`, the notices hook, `desktopEntry`, the e2e and sandbox scripts and the systemd unit run `tsx src/cli.ts` by path. The baseline gained adapter-to-adapter imports that were invisible while the files were unplaced (claude, http, cli, swipl, mcp reaching `sqlite/tasks`, `capabilities/registry`, `http/gate-route` and the like); phase 5 and 7 remove them.
- [x] **4. Engine and read models move.** Dispatcher, turn, loop, act, chain, commit, context, task service, cancel, dismiss, watchdog, timeouts, notices, task feed, turns registry, approvals settle → `core/app/`; graph, subagents, instance metrics, workflow runs, verification-loop runs, plan view, task views, team list, metrics series → `core/app/queries/`. Pure move; the baseline now shows the real I/O edges left. *Built:* the files named in `file-map.md` moved in five steps: engine, tasks and notices (`core/app/*.ts`), `chain/` (`core/app/chain/`), `models/{catalog,chain,router}` (`core/app/models/`), `turn.ts` and `code-runner.ts` (`core/app/runners/native.ts`, `code.ts`), the read models (`core/app/queries/`), and `tasks.ts`, split: states, transitions, `taskThread`, `taskIdOf` in `core/domain/task.ts`, operations in `core/app/tasks.ts`. `newTaskId` stays in `adapters/sqlite/tasks.ts` (`node:crypto`) until `Ids` (phase 5). `sources/schedule.ts` is `core/app/schedules.ts`; `capabilities/run-tool.ts` is `core/app/capability-tool.ts`. The two guard tests (`pep-coverage`, `core-imports`) follow the new paths. The baseline shrinks in `unplaced:` entries and now lists the I/O edges of `core/app` (`node:*`, `fs`, `Date.now`, timers, `process.env`, adapter imports) that phases 5 and 6 remove.
- [ ] **5. Small ports wired.** `Clock` gains `sleep` and `every`; `Ids`, `Env`, `EventPublisher`, `ProcessHost`, `Workspace` added and injected from `main/stack.ts`. Every `Date.now`, `randomUUID`, `process.env`, `setTimeout` in domain/app goes through them. Golden first: a run of the chain and dispatcher goldens with a pinned clock and ids. *Built (5a):* `Clock` (now, sleep, every) and `Ids` (`uuid`, `shortId`, `taskId`, `token`, `sameToken`; `src/ports/ids.ts`, `adapters/system/ids.ts`) are injected from `main/stack.ts` (`AppDeps`, `TaskServiceDeps`, `FireDeps`, `CodeRunnerDeps`, `TurnRegistry` take `ids`); `src/token.ts` is gone. `ModelCatalog` takes its env from `main/` (no `process.env` default). `src/core` has no `node:crypto`, `randomUUID`, `process.env`, `Date.now` or timer left. Adapters still use `node:crypto` and `process.env` directly, and `features/tasks/execute.ts` still takes `newTaskId` from `adapters/sqlite/tasks.ts`; those wait for 5b and phase 7. *Built (5b, events):* `src/events.ts` is split: `LiveEvent`, `LiveEventBody`, `AgentRun`, `LiveTurn` and the pure helpers (`stateAfter`, `shownState`, `trackLiveTurns`, `runState`) are `core/domain/events.ts`; `EventPublisher` (`emit`, `subscribe`) is `ports/events.ts`; the `EventBus` class is `adapters/memory/event-bus.ts`, built in `main/stack.ts`. Core and adapters type the dependency as `EventPublisher`; no `core/` file names `EventBus`. The baseline gains `domain/events.ts -> ports/{runner,store/approval,store/question}.ts` (the event types name `TurnStatus`, `Approval`, `Question`; they go when those types move to the domain) and `adapters/http/app.ts -> adapters/memory/event-bus.ts` (`createApp` still defaults to a fresh `EventBus` when a test gives none; it goes when `events` becomes required). *Built (5b, hosts):* `self-update.ts` and `server-lock.ts` are in `adapters/system/`, `workspace.ts` and `claude/worktree.ts` in `adapters/git/`. `Workspace` (`ports/workspace.ts`, `taskWorkspace`) is a required dep of `TaskServiceDeps`, `ActContext`, `TurnDeps` and `CodeRunnerDeps` and of the agentbus deps, built as `gitWorkspace` in `main/stack.ts`; `createApp` defaults to it when a test gives none (baseline `adapters/http/app.ts -> adapters/git/workspace.ts`, goes when `workspace` becomes required). `CapabilityHost` (`open`, `prompt`) and `CapabilitySession` are in `ports/capabilities.ts`; `capabilityHost()` (`adapters/capabilities/session.ts`) is built in `main/stack.ts` and `TurnDeps.connect` is gone (tests pass `capabilityHost(connect)`). `systemMessage` and `buildContext` take the capability prompt as a text argument. No `core/` file imports `adapters/capabilities`, `adapters/git` or `adapters/system/{self-update,server-lock}` except `core/domain/agent-config/fields.ts` -> `parseCapabilities` (phase 6). No `ProcessHost` port was made: core never called self-update or the server lock (`main/run.ts` does, and the dispatcher already takes a `hold` callback), and a port with no core caller would be dead structure; add one if phase 6/7 gives core a caller. New baseline entries: `adapters/claude/{instances,workdir}.ts -> adapters/git/worktree.ts` and `adapters/swipl/facts.ts -> adapters/git/workspace.ts` (adapter-to-adapter, leave with the phase 7 cleanup of adapter groups).
- [ ] **6. Definitions repository.** `agent.ts` splits: `Agent` and spec types to `core/domain`, loading to `adapters/definitions/`; the same for teams, workflows (load, resolve, router, list), skills, subagents, prompt files, team context, `models/config` (parse to domain, read to adapter), `sources/config`, `frontmatter`. `agent-code.ts`: `defineAgent` to `src/sdk/`, the loader to `adapters/definitions/`; the 15 agent packages and the template update. Golden first: every agent's loaded spec and one turn's built context.
- [ ] **7. Store split.** `Store` becomes the repositories and query ports above; callers take only what they use; `SqliteStore` is one adapter object that implements them all, built in `main`. `FeedbackRepo` and `PlanRepo` move into their features with their migrations. May split in 7a (core repositories) and 7b (feature repositories). Golden first: the store-touching goldens plus `GET /api/*` responses of the demo database.
- [ ] **8. Features layered.** Each `features/<id>/` gets `domain/ app/ ports/ adapters/`; routes, migrations and CLI commands to `adapters/`; `features/types.ts` splits into core and adapter slots. Golden: the feature goldens already there.
- [ ] **9. Contract and page.** `src/contract/` holds the wire types the page reads; `web/src` imports only it; a web-side rule in the layer test.
- [ ] **10. Enforce.** Baseline empty and deleted; `core-imports.test.ts` folds into `layers.test.ts`; `docs/architecture.md` gets the layer diagram; ADR 0142 accepted.
