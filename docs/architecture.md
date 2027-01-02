# Architecture

Condensed from the original architecture draft (Nov 30, 2026). Decisions are recorded in [decisions/](decisions/).

## Summary

MAORCH is one local server that runs every agent, routes their messages through a durable queue, and asks a small rule base (the gate) what each agent may do. Native agents call models through an OpenAI-compatible client (free OpenRouter models, Ollama as fallback). Heavy coding work goes to Claude Code, run headless on the user's subscription as one more agent. Everything listens on `127.0.0.1` only.

Requirements:

1. **Agents are code plus files.** `new Agent(...)` points at a folder (prompt, memory, rules, knowledge) that can be edited at any time; changes apply on the next turn.
2. **Agents talk to each other** through a message bus, and receive outside events (email, webhooks, schedules). A human can watch and join any thread.
3. **Two model routes.** Coding tasks go to the real Claude Code CLI; all other turns go through a model adapter.
4. **No native app.** A web UI on localhost.
5. **Logic programming** decides permissions, routing and delegation.

## Layers

`src/` is hexagonal and grouped by entity ([ADR 0206](decisions/0206-entity-first-code-standards.md), on top of [ADR 0142](decisions/0142-full-hexagonal.md)). The binding rules are in [standards](standards/README.md): where a file goes and what it may import ([layout](standards/layout.md)), what kind of component it is ([components](standards/components.md)) and how it is written ([patterns](standards/patterns.md)). `test/layers.test.ts` fails on any file that breaks the layout.

```
              web/src (the page)
                     │ types only
                     ▼
               src/contract
                     │
  src/adapters/in ───┼──► ports/in ◄── commands, queries ──► ports/out ◄── src/adapters/out
  http mcp cli timer │     (one per     (use cases)          (interfaces)   sqlite swipl claude
                     │      use case)        │                              openai git fs ...
                     │                       ▼
                     │                  domain/model, domain/errors
                     │                  (pure: no I/O, no clock, no ids)
                     │
                     │    └───────────── src/core/<entity>/ ─────────────┘
                     │
  src/core/engine    the long-running processes: dispatcher, runners, tool-call chain, watchdog
  src/core/shared    UseCase, DomainError, UnitOfWork, EventPublisher, Clock, IdGenerator
  src/features/<id>  optional modules with the same inside, reached through the registry
  src/main           builds every object by hand and connects them (one `<entity>.module.ts` each)
```

A request goes one way: an entry point in `adapters/in` parses it into a command or a query, a use case reads the entity through a repository, the entity decides, the repository stores, and the events go out after the commit. Nothing in `core` reads a clock, makes an id, reads the environment or touches the disk except through a port.

| Entity (`src/core/`) | What it is |
| --- | --- |
| `agent` | Agent and team folders: fields, prompts, skills, capabilities |
| `message` | The queue of messages and the threads they form |
| `task` | Tasks, their events, limits and budgets |
| `turn` | One run of an agent: sessions, steps, live activity |
| `approval`, `question` | What waits for the human |
| `gate` | The policy's input, answer, audit log and traces |
| `model` | The catalog, chains, routers and health of models |
| `workflow` | The list of workflows: shapes, who recommends them, and the runs of old ones |
| `worktree` | Git worktrees of instances and what may be swept |
| `plugin` | The folders of other repos that bring agents |
| `external-caller`, `subscription` | Outside sessions, and the notices they get |
| `schedule` | Timed and webhook messages |
| `metrics` | Cost, tokens and time over turns |

The features are `memory`, `feedback`, `evals`, `plans` (stored plans of old workflows, only read), `plugins`, `workflows` (shapes, runs and their engine) and `skills` (the [skill store](guides/skills.md): skills as versions in the database; no agent loads from it yet). `approvals`, `questions` and `tasks` are also entries of the registry, but their code is in the core entity of the same name.

## Tool-call chain and feature registry

[ADR 0128](decisions/0128-feature-modules-tool-call-chain.md). Every tool call runs through one ordered chain of interceptors (`src/core/engine/tool-call/`): resolve → guards → gate → approvals → limits → budget → audit → execute → metrics. Within a stage, core steps run before feature steps; a step that does not call `next()` ends the chain, so a guard error never reaches the gate. The core steps are in `steps/`, listed in `core-steps.ts` (a bus tool) and `hook-steps.ts` (the tools of Claude Code and the SDK, which run elsewhere). The gate is the policy decision point and the chain is the enforcement point: the audit row is written as soon as the decision is known, before any effect. Only the execute step gets the `EffectSink`.

Each feature is one `defineFeature({...})` in its `index.ts`, listed in `src/main/feature-list.ts`. `src/features/registry.ts` builds the lookup maps from them (tools, frontmatter fields, fact names, interceptors, external tools) and `adapter-registry.ts` the ones of the adapters (routes, migrations, CLI, repositories). Both throw `RegistryError` on a duplicate or a missing `dependsOn`. Core reads the registry and never imports a feature ([ADR 0139](decisions/0139-feature-modules-contract.md)). `test/chain/golden.json` pins the texts, decisions and audit rows of the chain.

## Iterative plan

Build in small iterations, each working and tested before the next starts.

### Iteration 1: two agents, a durable queue, a CLI

Scope:

- **Agent from a folder.** `agent.md` frontmatter has `name`, `model`, `can_message`; the body is the system prompt. Re-read every turn, so edits apply on the next turn with no file watcher.
- **One loop.** Claim a message, build context (prompt + `memory/MEMORY.md` + last N messages + trigger), call the model, run its tools, save, mark done.
- **Two tools.** `send_message(to, body)` and `remember(note)`.
- **Store.** SQLite `messages` table (`queued`, `claimed`, `done`) behind the `MessageQueue` port: `enqueue`, `claimNext`, `complete`.
- **Gate.** `gate(action) -> { decision, rule }`, a TypeScript function that checks `can_message`, with the same shape as the future `/gate` and Prolog.
- **Model.** One OpenAI-compatible client (OpenRouter or Ollama) plus a `FakeModel` for tests.
- **CLI.** `send`, `run [--once]`, `log`.

```
src/{agent,loop,store,gate,model,fake-model,cli,types}.ts
agents/planner/{agent.md, memory/MEMORY.md}
agents/writer/{agent.md, memory/MEMORY.md}
test/{loop,gate,store}.test.ts
```

Checklist:

1. [x] `pnpm test` passes with `FakeModel`: a message in gives a reply out; a send that `can_message` forbids is denied and logged with its rule; a claimed but never completed message is redelivered after a restart.
2. [x] `cli send planner "..."` prints a message id.
3. [x] `run --once` goes planner → writer → planner and stops when no messages are left.
4. [x] `log` shows the chain.
5. [x] Editing writer's `agent.md` changes its next reply with no restart.
6. [x] Removing writer from planner's `can_message` makes `log` show "denied by can_message".
7. [x] Killing the process mid-run and running again loses no messages.

Not in iteration 1: Prolog, UI, A2A (the `Envelope` keeps A2A's role/parts shape), MCP and agentbus, the Claude Code runner, multiple providers, topics, ask/reply, tasks, leases, compaction, events, skills, the localhost token.

### Iterations 2 to 7

| # | Adds | Test |
| --- | --- | --- |
| 2 | HTTP server; single-file page with Server-Sent Events (agent list, live transcript, box to post as human); localhost startup token | Send from the browser and watch turns stream live ([plan](plan/iteration-2/README.md), done) |
| 3 | `ClaudeCliRunner` (headless `claude -p --resume`), agentbus MCP (`send_message`, `remember`), `PreToolUse` hook calling `POST /gate` | Planner sends a coding task; Claude edits a file in a worktree and replies; a denied Bash command is blocked with its rule shown ([plan](plan/iteration-3/README.md), done) |
| 4 | Gate moves to Prolog (swipl-wasm), facts from frontmatter | Gate tests pass unchanged; a recursive reachability rule works ([plan](plan/iteration-4/README.md), done) |
| 5 | Outside events (webhook, schedule), hop limit, per-thread turn limit, approvals; lease renewal deferred | A webhook wakes an agent; a ping-pong loop stops at the limit; an approval pauses a run ([plan](plan/iteration-5/README.md), done) |
| 6 | The page rebuilt as a React app with a small build, replacing the single HTML file (ADR 0019), keeping the same API, live events, access checks and no-HTML-from-strings rule; then a conversation view with the thread's subconversation graph, rendered markdown, an agent details view, a database tab, Enter to send ([plan](plan/iteration-6/README.md), done) | Everything the single-file page does works in the React page; the human reviews a thread's subconversation graph and writes into one subconversation |
| 7 | Agent kinds (static, instantiated), parallel turns, instance routing, `effort:` for Claude agents, Claude subagents gated and shown | A static monitor woken by a schedule and two researcher instances in different threads run side by side; a Claude subagent's tool calls pass the gate and show on the page ([plan](plan/iteration-7/README.md), built) |
| 8 | Turn and instance metrics (context, tokens, cost, time, memory, CPU); agents ask the human questions with options | A running Claude turn shows its context use, memory and CPU; an agent's question with options is answered from the page and the answer reaches it in the thread ([plan](plan/iteration-8/README.md)) |
| 10 | N OpenAI-compatible providers, fallback chains and task routers for native agents ([ADR 0062](decisions/0062-providers-chains-routers.md)) | A chain agent answers from its second model when the first returns 429 and the page shows both attempts; a router sends a bug report to its code rule's model; a fixed agent behaves as before ([plan](plan/iteration-10/README.md)) |

### Deferred

Ideas, not plans, until a real need appears:

- Custom models, Hugging Face, ONNX, training export → a separate project.
- Interactive pty with typed prompts → headless only; attach stays optional.
- A2A Agent Cards and gateway → the `Envelope` shape is enough.
- Step-level run resume → replay the whole turn, made idempotent.
- Embeddings and the seven-layer context budget → last N messages + a memory index (ADR 0125); search over notes, expiry and promotion are deferred.
- Leases with heartbeat renewal → when a second worker or parallel turns exist (ADR 0036).

## Agent contract

Every agent, native or Claude Code, follows one contract. Only the runner differs.

| Part | Contract | Native agent | Claude Code agent |
| --- | --- | --- | --- |
| Folder | `agent.md`, `rules/`, `knowledge/`, `skills/`, `events.json`; notes in `data/memory/<agent>/` (ADR 0125) | Read by the context builder | The same memory block in its system prompt; skills loaded from the agent's folder as a local plugin (ADR 0078) |
| Bus tools | One **agentbus** MCP server: `read_inbox`, `send_message`, `ask`, `reply`, `update_task`, `remember`, `recall`, `forget`, `load_skill` | Called by the runtime | Added to its MCP config |
| Rules | Every action goes through `POST /gate` | Runtime calls the gate before each tool call and send | `PreToolUse` hook calls the gate, blocks on deny |
| Lifecycle | `turn.started`, `tool.called`, `waiting`, `turn.done` | Emitted by the runtime | Emitted by Claude Code hooks |
| Runner | `AgentRunner` | `NativeRunner` | `ClaudeCliRunner` |

```ts
interface AgentRunner {
  start(agent: AgentSpec): Promise<void>;
  deliver(msg: Envelope): Promise<void>; // run one turn for this message
  stop(): Promise<void>;
  status(): AgentStatus;                 // idle | working | waiting | error
}
```

**The gate** is the only place rules are evaluated:

```
POST /gate { agent, action, args } -> { decision: allow | deny | ask, rule: "needs_approval/1" }
```

Actions cover messages, tool calls, Bash commands, file edits and model routes, so Claude Code's shell and edit calls obey the same rules as native tools. `ask` marks the agent "needs you" and waits. Claude Code's own `settings.json` permissions are a second layer under the gate.

Claude Code CLI details (hooks, `--resume`, `stream-json`, `@imports`) must be checked against current docs before implementation.

## Agent definition

An agent is a folder; code only points at it. This section is the target layout; what is built today, and how to add an agent, is in [docs/guides/adding-an-agent.md](guides/adding-an-agent.md).

```
agents/reviewer/
  agent.md        # frontmatter = config, body = system prompt
  rules/*.pl      # this agent's rules, restrict-only (ADR 0083)
  knowledge/       # reference docs for humans, not loaded
  events.json     # outside events it receives (ADR 0085)
  agent.ts        # optional: its own tools, hooks and runner in code (ADR 0082, 0084)
  state/          # runtime-managed
```

```markdown
---
id: reviewer
name: Code reviewer
runner: native             # native | claude-cli | claude-sdk | antigravity-cli | code (ADR 0081, 0084, 0181)
model: openrouter/free
tools: [send_message, read_repo, create_task]
subscribes: [pr.opened]
can_message: [planner, dev]
---
You review pull requests for correctness and clarity...
```

```ts
const reviewer = new Agent({ dir: "agents/reviewer" });
const dev = new Agent({ dir: "agents/dev" });
runtime.register(reviewer, dev);
```

- The folder is the agent and is versioned in git; inbox position and tasks survive restarts.
- Notes the agent writes itself live outside the repo in `data/memory/<agent>/` (or `--memory <dir>`): `role/<topic>.md` for any project and `projects/<key>/<topic>.md` per repo. An old `memory/MEMORY.md` shows as a read-only `legacy` topic until `pnpm cli memory import` moves it ([ADR 0125](decisions/0125-scoped-agent-memory.md), [guide](guides/memory.md)).
- `can_message`, `subscribes` and `route` (the family of the `runner:` kind) also become facts for the logic engine.
- `capabilities:` opts an agent into shared powers such as a browser, each an MCP server per turn defined in `src/adapters/out/capabilities/` and gated by `capability_allowed/2` (ADR 0100, [guide](guides/capabilities.md)).
- An optional `agent.ts` (own tools, ADR 0082) and restrict-only `rules/*.pl` per agent (ADR 0083); `agent.ts` hooks and `runner: code` (ADR 0084); per-agent `events.json` (ADR 0085) ([docs/research/agent-packages](research/agent-packages/README.md)).
- `Agent` is our own class. A provider library only handles model calls (wrapped by `ModelGateway`). No LangChain, no Claude Agent SDK.
- `shared/` (at the project root) holds modules several `agent.ts` files import; shared rules are `rules/*.pl`; shared skills are `shared/skills/<name>/SKILL.md`, listed as `shared:<name>` in `skills:` and loaded as a second plugin (ADR 0127); the dev agents share four on sizing architecture to the project.
- Agents load skills from these folders and their own `skills/`. The database also keeps every core skill as versions that never change, filled from the folders at a server start or by `pnpm cli skills sync` ([ADR 0224](decisions/0224-one-store-of-skills.md), [guide](guides/skills.md)); loading from it is the next epic.

## Components (target)

All in one server process at first.

| Component | Role |
| --- | --- |
| Web UI | Agent board, live transcripts, approvals; talks to the server on localhost |
| API gateway | REST + live events; startup token check; `127.0.0.1` only |
| Event sources | Adapters turning email, webhooks, schedules, files into messages |
| Agent registry | Loads agent folders, holds `Agent` instances |
| Agent runtime | Runs one turn: context, model call, tool calls |
| Message bus | Mailboxes, topics, ask/reply, delivery and retries; persisted |
| Logic engine | Facts + rules: who may message whom, who takes a task, which route; every decision logged with its rule |
| Model router | The catalog in `config/models.json` (ADR 0062): a native agent's `model:` names a fixed model, a fallback chain or a rule-based router; Claude Code agents keep their `claude --model` |
| Claude Code workers | Headless `claude` turns in git worktrees |
| Store | Messages, runs, tasks, costs, audit log (SQLite) |

## Messaging

Agents never call each other directly. A message goes to the bus, which checks the gate, stores it, and wakes the receiver.

```ts
type Envelope = {
  id: string;
  thread: string;
  from: AgentId | "human";
  to: AgentId | `topic:${string}`;
  kind: "tell" | "ask" | "reply" | "event" | "task";
  replyTo?: string;
  body: string;        // markdown
  attachments?: FileRef[];
  hops: number;
  createdAt: string;
};
```

- **Direct** (`to: "reviewer"`), a **team** (`to: "team:dev"`, resolved to the team's lead, which routes the work to its members; [ADR 0096](decisions/0096-teams.md)) and, later, **topics** (`to: "topic:pr.opened"`) fanning out to subscribers.
- **Ask/reply** parks the sender until the reply or a timeout. **Tasks** create a board row with owner and status.
- **Human** is a participant who can post anywhere; rules can require approval.
- **Safety rails:** hop limit, per-thread turn limit, budgets. Blocked messages show the rule that blocked them.
- **Outside events** arrive as `kind: "event"`, `from: "source:<name>"`, only to subscribed agents, and are treated as untrusted data, never instructions. A schedule is not an outside event in this sense: it arrives as `kind: "tell"`, `from: "schedule:<name>"` ([ADR 0189](decisions/0189-schedules-do-not-taint.md)).

### Standards

- **A2A shapes** for messages (role + parts), task states (submitted, working, input-required, completed, failed, canceled) and artifacts. Not A2A over HTTP internally; an A2A gateway is deferred.
- **MCP** for tools, and as the bridge giving Claude Code `send_message` / `read_inbox`.
- Neither replaces the durable queue.

### Teams

A team is a folder `teams/<id>/team.md` naming a lead and members from `agents/`, with a charter as its body ([ADR 0096](decisions/0096-teams.md), [guide](guides/teams.md)). Each agent is in one team or none. `team:<id>` is accepted wherever an agent id is and resolves to the lead before the gate; the message or task records the team. The lead sees its team block (charter, members) every turn and hands work to members with `create_task` (`team_routes/2`). Members stay directly addressable. Teams are flat; nested teams, team-only entry and team broadcast are deferred. Starting teams: `dev` (lead `lead`) and `ml` (lead `ml-planner`); `ops`, `researcher` and `feedback` are in none.

## Persistence and recovery

The queue is a SQLite table, not an in-memory bus. Every message is written (WAL, fsync on commit) before the sender gets an ok.

```
messages(id, thread, from, to, kind, body, status, lease_until, attempts, created_at)
status: queued -> claimed -> done   (or failed after N attempts)
```

- Claimed messages are marked `done` only after the turn is saved; unfinished claims return to `queued` on restart.
- Delivery is at-least-once; the message id makes handling idempotent.
- **One writer of turns:** only the server process claims messages and commits turns. Claude Code, the agentbus MCP server and other processes go through the server API. The CLI commands the human runs (`send`, `cancel`, `approve` and the like) open the same database and write it themselves, in short transactions.
- **Leases** are deferred: one process owns the queue and `recover()` re-queues claims on start ([ADR 0036](decisions/0036-lease-renewal-deferred.md)); `run` and `serve` lock the database (`<db>.server.pid`) before that, so a second server exits instead of re-queuing the first one's turns ([ADR 0099](decisions/0099-one-server-per-database.md)). Parallel turns in that one process do not change this ([ADR 0050](decisions/0050-parallel-turns.md)).
- **Repositories and readers** in each entity's `ports/out/` cover all storage, so Postgres would be a new implementation, not a rewrite: `MessageQueue`, `TaskRepository`, `AuditLog`, `TurnReader` and the others. A use case takes only the ones it uses. `src/adapters/out/sqlite/` implements them over one connection, opened in `main/`. What a feature stores is the feature's own: the port in its `ports/out/`, the SQLite class and the migrations in its `adapters/out/sqlite/`, built from the shared database by its registry entry (the `stores` slot).
- **The page reads the server only through `src/contract/`** (`wire.ts`: type-only re-exports of every type the page reads; `views.ts`: the response shapes the HTTP adapters build). `test/layers.test.ts` fails on any other import from `web/src` into `src/`.
- Claude Code session ids are stored; on restart, agents resume with `claude --resume <id>` in the same worktree.

## Model routing

| | Provider route | Claude Code route |
| --- | --- | --- |
| Used for | Chat, planning, triage, summaries, reviews | Multi-file changes, refactors, features, debugging |
| Runs as | `ModelGateway` HTTP call (OpenRouter, Ollama, other OpenAI-compatible) | `claude -p --resume <id> --output-format stream-json` in a worktree |
| Paid by | Free tiers | User's Claude subscription |

A third route, `antigravity` (`runner: antigravity-cli`, [ADR 0181](decisions/0181-antigravity-cli-runner.md)), runs Google's `agy --print=` in a worktree on the user's own account. Its `PreToolUse` hook calls `POST /gate/antigravity`, the turn fails closed, and no cost is reported ([guide](guides/antigravity-agents.md)). Each turn's run files are in a fresh private `agentbus-agy-*` folder in the OS temp folder, removed when the turn ends; its token counts are summed from the stream's steps.

```ts
interface ModelGateway {
  id: string;
  complete(req: ModelRequest): AsyncIterable<ModelEvent>;
  cost(usage: Usage): number;
}
```

- Model names are aliases mapped in one config file.
- Free models: OpenRouter free tier (20 req/min; 50/day, or 1,000/day after a one-time 10-credit purchase) with Ollama as the unlimited local fallback. Check limits and privacy settings before use; free models are tested for tool-call reliability before agents rely on them.
- Claude Code route stays personal, low-volume automation; check Anthropic's terms before running it unattended. It can switch to an API key with no other changes.

## Context

Rebuilt from the store on every model call, so switching model or recovering from a crash just rebuilds it. It uses: system prompt + memory + last N messages + trigger. The memory block lists the agent's role topics and the topics of this turn's project (the task's `workspace`, else the agent's), inlines only `load: always` topics, and leaves the rest to `recall` ([ADR 0125](decisions/0125-scoped-agent-memory.md)). The system message is, in order: the `agent.md` body, the agent's `SOUL.md`, the human's `user/USER.md` (shared, git-ignored, capped at 4,000 characters; [ADR 0097](decisions/0097-user-and-soul-files.md)), Runtime, the team block, memory and the `context` hook's text. Later layers (skill index, thread summary, current task steps, compaction, on-demand search tools) are deferred. Claude Code manages its own context; the runner passes the same system prompt with `--append-system-prompt` on a new session and in the message when it changes on a resumed one ([ADR 0026](decisions/0026-claude-system-prompt-flag.md), [0029](decisions/0029-resumed-session-prompt-updates.md)). Re-injecting a summary via `SessionStart` / `PreCompact` hooks is deferred.

## UI (iteration 2+)

A board with one card per agent: state (idle, thinking, running tool, waiting, needs you, error, paused), route, current activity, inbox count, free requests left. Clicking a card opens a live transcript. For Claude agents the transcript comes from the `stream-json` output; an optional **Attach** opens `claude --resume <id>` in a terminal, and deliveries wait while attached.

From iteration 6 ([plan](plan/iteration-6/README.md)), the page is a React app and adds:

- **Conversation view:** talking with an agent in a thread, a right-hand panel shows the thread's subconversations as a directed graph rooted at the human. Selecting one shows its messages, and the human can write into it.
- **Markdown** in message bodies and answers is rendered, sanitised.
- **Agent details:** one button shows an agent's definition, the rules that apply to it, its sessions, pending messages and approvals, and its loop (turns, model and tool calls).
- **Database tab:** the stored agent data, read-only.
- **Input:** Enter sends, Shift+Enter adds a new line.

## Conversations and instances

Vocabulary ([ADR 0040](decisions/0040-subconversations-and-agent-kinds.md)):

- **Thread (conversation):** every message with the same `thread` id. A thread is started by the human, by an outside event (`source:<name>`) or by a schedule (`schedule:<name>`), which is its root.
- **Subconversation:** the messages in one thread between exactly two agents (not the human), in both directions; it can hold any number of messages from either agent. A thread's subconversations form a directed graph rooted at the human: if A, working on the human's message, asks B, and B asks C, the graph is `human → A → B → C`. An edge points from the agent that opened the subconversation to the one it asked.
- **Instance:** one running context of an agent. Today a native agent has no lasting instance: each turn rebuilds its context from the store (§ Context). A Claude agent has one session per agent and thread (ADR 0025), resumed on its next message in that thread, all in the agent's one worktree (ADR 0024).

Agent kinds (built in iteration 7, [ADR 0049](decisions/0049-instances-and-agent-kinds.md)):

- **Static:** at most one instance at a time. Meant for long-lived, single-purpose agents, for example one that monitors a service. It is woken by events (schedules, webhooks) like any agent, not run as a process that never ends.
- **Instantiated:** any number of instances can run at once without affecting each other, for example a researcher.

The questions raised before iteration 6, as iteration 7 answered them:

| Question | Answer (iteration 7) |
| --- | --- |
| When an agent messages another, which instance picks it up, or does a new one always start? Reusing an ongoing instance may be wanted. | An instance is (agent, thread). Messages are addressed to the agent, and the thread picks the instance, so a reply reaches the instance already working in that thread and a new thread starts a new one. A static agent runs one turn at a time; an instantiated one runs one per thread. Up to `--parallel` turns run at once ([ADR 0049](decisions/0049-instances-and-agent-kinds.md), [0050](decisions/0050-parallel-turns.md)). Instantiated Claude agents work in one worktree per thread ([ADR 0051](decisions/0051-worktree-per-instance.md)). Addressing a specific instance from another thread is deferred. |
| How is effort set for a Claude agent, and can it be set per agent? | `effort:` in `agent.md`, passed as `claude --effort` ([ADR 0047](decisions/0047-claude-effort.md)). Native agents ignore it. |
| Can a Claude agent spawn subagents, and can the page show them? | Yes, with `subagents: true`. The tool is gated by `subagent_allowed/1`, and the subagent's own tool calls pass the same gate under the agent's turn token. Its steps are stored with the turn, and the page nests them in the details and draws them in the tree ([ADR 0048](decisions/0048-claude-subagents.md)). |

## Logic programming

Rules run the control plane, not the agents' thinking. Facts come from agent files and live state:

```prolog
agent(reviewer). route(reviewer, provider). can_message(reviewer, dev).
allowed(From, To) :- can_message(From, To), budget_left(From, B), B > 0.
allowed(human, _).
needs_approval(Tool) :- tool_effect(Tool, external).
```

- Explainable: every block or route shows the rule that fired.
- Editable in `rules/*.pl` without touching TypeScript.
- Behind one function: a TypeScript rule table in iteration 1, Prolog in `rules/*.pl` on swipl-wasm since iteration 4 (ADR 0033, 0034).
- **Injection and self-modification guards:** a thread with outside content is tainted, and Claude Code routing, Bash or edits in it require approval; `rules/` is read-only to agents; memory stays writable.

## Access: local only

The server listens on `127.0.0.1`; no login. Localhost is not automatically safe, so from iteration 2:

- A random token is generated at startup, printed, and required on every request and live connection.
- Requests whose `Host` is not `localhost`/`127.0.0.1` or whose `Origin` is not the UI's own are rejected (DNS rebinding).
- No permissive CORS.

## Open choices

| Choice | Status |
| --- | --- |
| Language | Decided: TypeScript on Node |
| Server and UI | Decided: Hono (ADR 0018); the page is a React app built with Vite (ADR 0041) |
| Logic engine | Decided: swipl-wasm, iteration 4 |
| Store | Decided: SQLite |
| Providers | Decided: free tiers (OpenRouter) + Ollama; Claude Code on subscription |
