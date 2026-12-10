# Software architecture of the server

Question: how should the server's own code (`src/`, about 24k lines) be organised as features keep landing, and which architectures are worth adopting?

An exploration from a desktop session on 2026-12-10: the import graph of `src/`, each file's header and exports, and the files one feature commit touched. Nothing here is decided until an ADR says so.

## What the code looks like today

- About 24k lines of TypeScript in `src/`, 59 files flat at the root, 14 subfolders. The page (`web/`) is another 10k lines.
- **No import cycles.** The composition root (`cli/stack.ts`) is clean, and the main ports already exist: `Store`, `ModelAdapter`, `AgentRunner`, `Gate`.
- **The root is a hub.** `types.ts` is imported by 80 files, `store.ts` by 53, `store/tasks.ts` by 33. Most edges between folders point back to the root (58 from `server/`, 36 from `claude/`, 36 from `cli/`).
- **A feature touches many shared files.** The feedback commit (`5495864`) touched 26 non-test files, 14 of them shared: `act.ts`, `tools.ts`, `types.ts`, `frontmatter.ts`, `agent-config/fields.ts`, `agent-code.ts`, `prolog/facts.ts`, `store/schema.ts`, `store/types.ts`, `store/sqlite-store.ts`, `server/app.ts`, `cli/main.ts`, `agentbus/external.ts`, `notices.ts`.
- **`act.ts` is a dispatch hub**: an `if (action.kind === …)` chain that imports every feature (tasks, feedback, memory, plans, workflows, capabilities, agent code). Parts of the same path are repeated in the native runner, the agentbus server, the Claude hook route and the SDK runner.
- **Some features are already sliced**: `feedback/`, `memory/`, `adaptive/`, `workflow-kinds/`, `capabilities/`. Capabilities is the model to copy: a file plus a line in a registry. Others are loose at the root: eight `workflow-*.ts`, seven `task-*.ts`.

## Components by kind

| Kind | Nature | Components | Where |
| --- | --- | --- | --- |
| Entry points (driving adapters) | Translate an outside call into a message or action; no logic of their own | HTTP API (about 18 routes), SSE, the gate hook endpoint for Claude's `PreToolUse`, CLI (about 15 commands), agentbus MCP (internal, external, stdio bridge), webhooks and schedules, the Claude Code plugin | `server/`, `cli/`, `agentbus/`, `sources/`, `plugin/` |
| Composition root | Wires everything at start | `startStack`, `run` | `cli/stack.ts`, `cli/run.ts` |
| Execution engine | Stateful, lives as long as the process; runs turns | dispatcher, four runners behind `AgentRunner` (native, claude-cli, claude-sdk, code), the turn loop, `act`, commit, context builder, turn registry, cancel, watchdog, task timeout, server lock, self-update | `dispatcher.ts`, `loop.ts`, `turn.ts`, `act.ts`, `commit.ts`, `context.ts`, `claude/runner.ts`, `claude/sdk-runner.ts`, `code-runner.ts` |
| Policy | Pure decision: allow, deny or ask, with the rule that fired | `Gate` and Prolog (engine, facts, rules, reachability), approvals settlement, delegation guards, thread taint and limits, team addresses | `gate.ts`, `prolog/`, `rules/*.pl`, `agents/*/rules/*.pl`, `approvals.ts`, `task-guards.ts`, `thread-context.ts`, `address.ts` |
| Features (domain services) | Business capabilities; each adds tools, tables, rules, routes, commands | see the next section | root `task-*`, `workflow-*`, `questions.ts`, `teams.ts`, `notices.ts`, `metrics.ts`; `feedback/`, `memory/`, `adaptive/`, `workflow-kinds/` |
| Definition loaders | Read files on every turn, no state | agent folder (`agent.md`, frontmatter, `SOUL.md`, `USER.md`), `agent.ts`, skills, subagents, teams, workflows, `models.json`, `events.json` | `agent.ts`, `frontmatter.ts`, `agent-config/`, `agent-code.ts`, `prompt-files.ts`, `skill-files.ts`, `subagent-files.ts`, `teams.ts`, `workflow-load.ts`, `models/config.ts`, `sources/config.ts` |
| Infrastructure (driven adapters) | The outside world behind ports | SQLite store (10 sub-stores, schema v17); model clients (OpenAI-compatible, fake, catalog, chain, router, health); the Claude process (spawn, args, stream-json, worktrees, `ps` samples); capabilities (an MCP server per turn); git | `store/`, `model.ts`, `openai-model.ts`, `models/`, `claude/`, `capabilities/` |
| Read models | Derived on read, never write | thread graph, subagent tree, instance metrics, workflow runs, verification-loop runs, plan view, thread stats, metrics roll-up and series, agent details, log, database browse | `graph.ts`, `subagents.ts`, `instance-metrics.ts`, `workflow-runs.ts`, `workflow-kinds/verification-loop-runs.ts`, `adaptive/plan-view.ts`, `store/thread-stats.ts`, `store/metrics-*.ts`, `store/agent-details.ts`, `store/log.ts`, `store/browse.ts` |
| Live event fabric | In memory, publish and subscribe | `EventBus` (feeds SSE), notices, task feed | `events.ts`, `notices.ts`, `task-feed.ts` |
| Shared kernel | Types only | `types.ts`, `runner.ts`, `steps.ts`, `token.ts` | root |

Outside `src/`: content (19 agents, 3 teams, 3 workflows, 3 rule files, 4 shared skills, `config/`, `user/`), the page (`web/`), dev tooling (`scripts/`: fakes, sandboxes, seeds) and 111 test files.

The flat root mixes the engine, features, loaders and read models; a file's kind cannot be seen from where it lives.

## Feature examples

Each row is a candidate feature module, with what it would own.

| Feature | Agent tools | Store | Frontmatter | Gate | API and CLI |
| --- | --- | --- | --- | --- | --- |
| tasks | `create_task`, `update_task`, `reply_task`, `cancel_task`, `get_task`, `list_tasks` | `tasks`, `task_events` | `accepts_tasks_from`, `max_budget_usd`, `max_concurrent_tasks`, `workspaces` | depth, cycles, open tasks, budgets | `/api/tasks`, external MCP |
| memory | `remember`, `recall`, `forget` | files in `data/memory/` | | memory scope | `pnpm cli memory`, agent details |
| feedback | `give_feedback`, `amend_memory`, `resolve_feedback` | `feedback` | `handles_feedback` | `amend_memory/4` | `/api/tasks/:id/feedback`, `pnpm cli feedback` |
| questions | `ask_human` | `questions` | | | `/api/questions`, `pnpm cli answer` |
| approvals | (the gate's `ask`) | `approvals`, grants | | `needs_approval` | `/api/approvals`, `decide_approval` |
| workflows | `read_workflow` | (derived from tasks) | `workflows:` | | `/api/workflows`, `pnpm cli workflows` |
| adaptive plans | `get_plan`, `set_plan`, `update_plan` | `plans` and revisions | | | `/api/tasks/:id/plan`, `pnpm cli plan` |
| teams | `list_agents` team block | (files) | (`team.md`) | `team_routes/2` | `/api/teams`, `pnpm cli teams` |
| subscriptions and notices | `subscribe`, `unsubscribe`, `read_notices` | `subscriptions` | | | external MCP, `wait-notices` |
| metrics | | turn columns | | | `/api/metrics` |
| event sources | | `schedules` | `events.json` | `subscribes` | `/hooks/*` |
| capabilities | `mcp__<cap>__*` | | `capabilities:` | `capability_allowed/2` | already a registry |
| self-update | `apply_update` | | | ops only | |
| stall recovery | | reads tasks | | | `--stall-minutes` |

Not features, the core they plug into: the dispatcher, the runners, the turn loop, commit, the gate engine, the queue, the event bus. The core never imports a feature.

Borderline: **tasks** is used by workflows, feedback, guards and notices, so it is nearly core; it could be the one feature others may depend on. **Approvals** is tied to the gate's `ask` and could sit in policy.

What feedback would have looked like as a module, one folder plus one registry line instead of 14 shared files:

```ts
export const feedback = defineFeature({
  id: "feedback",
  tools: [giveFeedback, amendMemory, resolveFeedback],
  frontmatter: [{ key: "handles_feedback", type: "boolean" }],
  migrations: [v17_feedback],
  facts: (spec) => (spec.handlesFeedback ? [`handles_feedback(${spec.id})`] : []),
  routes: (app) => app.route("/api/tasks/:id/feedback", feedbackRoutes),
  cli: [feedbackCommand],
  external: [giveFeedback], // also on /mcp/external
});
```

## Architectures considered

They sit on different axes and combine; none replaces modules plus hexagonal.

### Code layout

- **Tidy folders only.** Move root files into `core/`, `tasks/`, `workflows/`; split `types.ts` by domain. A day or two, no behaviour change, does not fix the shotgun surgery.
- **Feature modules with a registry (chosen to start).** The capabilities pattern for every feature, as above. `act.ts` becomes a lookup. Moves one feature per PR.
- **Ports and adapters, light (chosen with modules).** A pure domain (`Envelope`, `Task`, `Turn`, `Plan`) and ports for SQLite, model clients, the `claude` CLI and SDK, swipl, the clock and the file system. About half exists. Applied where it pays (tests without SQLite, an injected clock), not as a rule everywhere.
- **Microkernel.** Features as folders discovered at start, like `agents/` and `capabilities/`. Needs a stable plugin API; only if outside authors appear.
- **Microservices.** Rejected: local only, one writer.

### Tool-call path

- **Interceptor chain (chosen to start).** Every tool call goes through an ordered chain: resolve address, guards, gate, approvals, taint, budget, execute, audit, metrics. One chain shared by the native runner, agentbus, the Claude hook route and the SDK runner. Features add tools and interceptors, not branches. Small cost, follows from the modules.
- **PDP/PEP vocabulary.** The gate is the policy decision point; `act`, the hook and the SDK's `canUseTool` are enforcement points; facts are the information point. Naming only, plus a test that no side effect skips an enforcement point. Free; goes in the same ADR.

### Runtime

- **Actors with supervision (Erlang/OTP style).** An instance `(agent, thread)` is an actor whose mailbox is the queue. The watchdog, the timeout resume-once, cancel and the dismiss cascade are supervision logic spread over five files; a supervision tree with explicit strategies would gather them. The task tree already is one. Strong fit, mostly a reframing.
- **Reconciliation loops (Kubernetes style).** Desired state (folders, tasks, plans) against actual state (turns, worktrees, processes). The watchdog, `worktrees --prune`, `dismissStale`, schedule firing and rule reload are reconcilers written each its own way; one `Reconciler` shape (observe, diff, act, record) and recovery as "run every reconciler once". Pairs with supervision.
- **Durable workflow engine (Temporal style).** Deterministic workflow state machines replayed from a log. The rigid parts of `verification-loop` and `adaptive` (iteration limits, approval stops, fan-out and join) are what an LLM lead does worst and pays tokens for. Conflicts with ADR 0108's free-form markdown, so only as a hybrid; worth an experiment on verification loops.
- **Control plane and workers.** Claude turns in worker processes with leases. `apply_update` would not wait for turns, a crash would not take the server down. Needs the leases ADR 0036 deferred; wait for the pain.

### State

- **Event sourcing and CQRS.** `task_events` already has a per-task `seq` and about eleven read models are derived on read. Messages, approvals, questions, plans and feedback are mutable rows, so live views copy changes by hand into the `EventBus`, notices and SSE. Full event sourcing is costly; the middle path is an **outbox**: every commit writes its events to one `events` table in the same transaction and the bus tails it. Most of the value of ADR 0063's "one stored event log" for a fraction of the cost.
- **Blackboard.** Agents post typed artifacts (spec, findings, plan, verdict) to a board per task tree. Today they pass text and the page parses verdicts out of subtasks (`verification-loop-runs.ts`). Worth it as one feature module, not as the architecture.

## Order

| Axis | Pick | When |
| --- | --- | --- |
| Code layout | feature modules + light hexagonal | first |
| Tool-call path | interceptor chain, PDP/PEP names | first, with the modules |
| Runtime | supervision + reconcilers | next; gathers existing logic |
| State | outbox event log | next |
| Shared artifacts | blackboard as a feature | experiment |
| Workflows | engine for loop and adaptive kinds | experiment |
| Process split | control plane and workers | when restarts or crashes hurt |
| Microservices | no | |

## Open questions for the first step

1. Does each feature contribute Prolog facts, and how are fact-name collisions avoided, or does `prolog/facts.ts` stay one builder?
2. Does each feature own its migrations, or does one schema version stay (v17 today)?
3. Is `tasks` core or a feature others may depend on?
4. Does the page (`web/src`) follow the same split?
5. Which feature moves first? Feedback (newest, already in a folder) is the cheapest proof.
