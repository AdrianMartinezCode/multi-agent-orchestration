# Terminal-accessible agents: standard core and researcher agent

Investigation and design, 2026-12-06. Exported from the project design page "Terminal-accessible agents: standard core and researcher agent", with a section added on how it maps onto this repo.

Status: **design agreed, not built.** Nothing here is implemented or tested. Agent SDK option names in the code samples must be checked against the installed version. Where this conflicts with an accepted ADR, the ADR stands until a new ADR supersedes it ([0063](../../decisions/0063-standalone-agents-and-external-orchestrators.md) is the proposed one).

### Decisions (2026-12-06)

- The researcher is a **standalone agent** run by our server (`new Agent()` → Agent SDK `query()`), with its own subagents (`research-worker`, `citation-checker`). It is **never** a subagent of the calling Claude session.
- Any outside Claude session (terminal, desktop, claude.ai) is an **orchestrator**: it reaches agents only through the agentbus MCP task tools.
- **Runs must be watchable live**: UI via SSE, outside sessions via `watch_task`, Claude Code terminal via a plugin background monitor.
- The researcher **accepts tasks from other agents** (`accepts_tasks_from: ["*"]`), under the gate guards in "Tasks between agents".
- Claude-backed agents move to the **Agent SDK** (`query()`) instead of `claude -p --resume`, for the subagent event stream, in-process gate callbacks and budgets.

## Recommendation

Make the researcher a first-class agent that your server runs, with its own subagents, and let any outside Claude session act as an orchestrator through the agentbus MCP server. The terminal session never hosts the researcher; it hands the researcher a task and watches it, the same way the UI does.

1. **Every agent is a server-side run.** `new Agent()` loads `agents/<name>/agent.md` and starts a run through its runner (native or Claude). Runs, tool calls and subagents emit the same events into SQLite, so the UI can show every agent live, including work started from a terminal.
2. **Subagents belong to the agent, not to the caller.** An agent lists its own helpers in `agents/<name>/subagents/*.md`. The Claude runner passes them to the Agent SDK as `agents`, so the researcher's workers run inside the researcher's run, each with its own context. The SDK tags every subagent message with `parent_tool_use_id` and `agent_id`, which the runner turns into `subagent.started` and `subagent.done` events for the UI.
3. **Outside Claude sessions are orchestrators, not hosts.** A terminal Claude (or claude.ai, or the desktop app) connects to agentbus and gets task tools: `list_agents`, `create_task`, `get_task`, `reply_task`, `cancel_task`. It is registered on the bus as an `external:<session>` participant, so the gate applies to it and the UI shows what it asked for.
4. **Files stay in Claude Code format.** `agent.md` and `subagents/*.md` use Claude Code's subagent frontmatter, so they need no translation for the SDK and stay readable by anyone who knows Claude Code. Distributing them as a terminal plugin becomes optional, not the main path.

The researcher itself keeps Anthropic's design: a lead that plans and delegates, parallel workers with their own context and tool budgets, compressed findings, one-pass writing, and a separate citation pass. Only where it runs changes.

## Claude Code extension points compared

Subagents give an agent its identity, skills give it know-how, MCP gives it live tools, hooks enforce rules, and a plugin bundles all four. The Agent SDK runs the same pieces from your own code.

| Mechanism | What it is | What it gives a dedicated agent | Works outside Claude Code | Fit with `new Agent(...)` + files |
|---|---|---|---|---|
| [Subagent](https://code.claude.com/docs/en/sub-agents) (`agents/*.md`) | Markdown file, YAML frontmatter, body = system prompt | Own system prompt, context window, tool allowlist, model, effort, `maxTurns`, persistent `memory` dir, preloaded `skills`. Invoked by auto-delegation, `@agent-name`, or `claude --agent name` for the whole session | Agent SDK only (same format) | Direct: the agent folder's `agent.md` is this file |
| [Skill](https://code.claude.com/docs/en/agent-sdk/skills) (`skills/<name>/SKILL.md`) | Instructions + scripts + references, loaded on demand | Procedures (research method, report template) and user-invocable `/commands` | Yes: [Agent Skills open standard](https://agentskills.io/), used in claude.ai, desktop, API and 70+ other tools | The agent's `skills/` folder; preload with the `skills:` field |
| [MCP server](https://code.claude.com/docs/en/mcp) | Process exposing tools, resources and prompts | Live actions and data: inbox, send message, tasks, memory search | Yes: claude.ai connectors, desktop, any MCP client | The agentbus: the same API the React app calls |
| [Hooks](https://code.claude.com/docs/en/hooks) | Commands run on lifecycle events | Deterministic rules: `PreToolUse` calls `/gate`, `SubagentStop` logs results | Claude Code and Agent SDK | The gate: already a `PreToolUse` HTTP hook (ADR 0021) |
| [Plugin](https://code.claude.com/docs/en/plugins-reference) + marketplace | Folder with `.claude-plugin/plugin.json` bundling the above | One install, versioned, namespaced (`orchestrator:researcher`), `userConfig` prompts for settings | Plugins also install in claude.ai and Cowork, unless they ship a `bin/` folder | The agent repo becomes the plugin |
| [Agent SDK](https://code.claude.com/docs/en/agent-sdk/claude-code-features) | Claude Code as a TS or Python library | Same loop, tools, subagents, skills and hooks, driven from code; `settingSources` and `plugins` load the same files | n/a (it is your code) | How the server runs Claude-backed agents headless |
| [Agent teams](https://code.claude.com/docs/en/agent-teams) | Several Claude Code sessions with a shared task list and mailboxes | Peer-to-peer messaging between agents | No; experimental, interactive only, one team per session | Useful reference for your bus design; not a foundation to build on |

Two details matter for the design. Plugin subagents ignore `hooks`, `mcpServers` and `permissionMode` for security, so those go at plugin level (`hooks/hooks.json`, `.mcp.json`). Subagents can nest up to three levels by default, which is enough for lead → worker.

## Agent contract: runs, subagents and orchestrators

One contract covers who may start work, where it runs and what the UI sees. The table extends the contract already in the architecture plan (Agent Card, agentbus, `/gate`, `AgentRunner`, lifecycle events).

```text
 ┌──────────────────────────┐                      ┌──────────────────────────────┐
 │ React UI (you)           │                      │ Outside Claude session       │
 │ live tree: task/run/subs │                      │ terminal, desktop, claude.ai │
 │ can also create tasks    │                      │ bus identity: external:<id>  │
 └────────────┬─────────────┘                      └──────────────┬───────────────┘
   create task, watch (SSE)                              MCP task tools
              ▼                                                   ▼
        ┌───────────────────────────────────────────────────────────────┐
        │ Server: agentbus MCP (list_agents, create_task, get_task, ...)│
        │         /gate checks every caller and tool call               │
        │         SQLite: tasks, runs, events                           │
        └───────────────┬───────────────────────────────▲───────────────┘
                   starts run                     events, result
                        ▼                               │
 agents/researcher/  ┌──────────────────────────────────┴──────────────────────┐
   agent.md     ···> │ researcher run (Agent SDK query, lead agent)            │
   subagents/        │  [research-worker 1] [research-worker 2] [citation-chk] │
                     └─────────────────────────────────────────────────────────┘
```

The outside Claude session and the UI are both callers of the server. The researcher and its subagents live in one server-side run, which reports every step back as events.

| Piece | Rule | Why |
|---|---|---|
| Agent | A folder `agents/<name>/` with `agent.md`, optional `subagents/`, `skills/`, `memory/` | Same shape for native and Claude-run agents |
| Run | Every piece of work is a run on the server, with `run_id`, `agent`, `task_id`, `parent_run_id` | The UI can list and watch everything; nothing hides inside a terminal |
| Subagent | A helper declared by the agent, run inside the agent's run; never addressable on the bus | Keeps workers cheap and private; the agent stays the one accountable for the result |
| Task | The unit an orchestrator hands over: `submitted → working → input-required → completed / failed / canceled` (A2A states) | Long jobs return at once with a `task_id`; the caller polls or waits |
| Orchestrator | Any participant that creates tasks: the human in the UI, another agent, or an `external:<session>` Claude | One permission model; the gate sees who asked |
| Events | `run.started`, `tool.called`, `subagent.started`, `subagent.done`, `task.state`, `run.done`, each with `run_id` and `parent_run_id` | The UI draws a tree: task → agent run → subagents |

The split between agents and subagents is a design choice: promote a helper to a full agent only when other agents or orchestrators need to call it directly. The researcher's workers do not, so they stay subagents.

## Suggested structure

The repo keeps one folder per agent, and helpers live inside the agent that owns them.

```text
agents/
├── researcher/
│   ├── agent.md                  # the lead: Claude Code subagent format + orchestrator: block
│   ├── subagents/
│   │   ├── research-worker.md    # private helper, same format
│   │   └── citation-checker.md
│   ├── skills/                   # research, cite-sources, report-format (SKILL.md each)
│   └── memory/MEMORY.md
├── planner/agent.md
└── writer/agent.md
runs/<task_id>/                    # workspace per task: brief, findings, report, sources
src/  agent.ts  runners/{native,claude}.ts  bus/  gate.ts  store.ts  ui/
```

The lead's file:

```markdown
---
name: researcher
description: Lead researcher. Takes a question, returns a cited report.
tools: Agent, WebSearch, WebFetch, Read, Write, Skill
model: opus
effort: high
maxTurns: 60
skills: [research, cite-sources, report-format]
orchestrator:
  runner: claude              # native | claude
  subagents: [research-worker, citation-checker]   # from ./subagents/
  can_message: [planner, writer]
  accepts_tasks_from: ["*"]   # you, outside sessions and any agent
  limits: { max_subagents: 6, max_budget_usd: 3, spawn_depth: 1 }
---
You are the lead researcher. Plan, delegate each sub-question to research-worker, ...
```

The Claude runner turns that folder into one Agent SDK run and the stream into events:

```ts
const def = loadAgent("agents/researcher");     // agent.md + subagents/*.md
const run = store.startRun({ agent: def.name, taskId, parentRunId: null });

for await (const msg of query({
  prompt: task.input,
  options: {
    systemPrompt: def.body,
    allowedTools: def.tools,
    model: def.model,
    agents: def.subagents,           // { "research-worker": { description, prompt, tools, model, maxTurns } }
    cwd: `runs/${taskId}`,
    settingSources: [],              // only what the agent folder declares
    maxBudgetUsd: def.orchestrator.limits.max_budget_usd,
    env: { ...process.env, CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1" },
    mcpServers: { agentbus: busFor(def.name) },   // send_message, update_task, remember
    hooks: { PreToolUse: [{ hooks: [gateHook(def.name, run.id)] }] },
  },
})) {
  bus.emit(toEvent(run, msg));       // parent_tool_use_id / agent_id -> subagent.started|done
}
```

The agentbus tools an outside Claude session gets:

| Tool | Input | Returns |
|---|---|---|
| `list_agents` | none | Name, description, accepted task kinds, from each `agent.md` |
| `create_task` | `agent`, `input`, optional `wait_seconds`, `notify: true` | `task_id`, state; the result too if done within `wait_seconds` |
| `get_task` | `task_id` | State, last events, result and file paths when completed |
| `watch_task` | `task_id`, `after_seq`, `wait_seconds` (max 30) | New events since `after_seq` and the next cursor; waits until one arrives |
| `reply_task` | `task_id`, `message` | Answers an `input-required` question from the agent |
| `cancel_task` | `task_id` | Final state |
| `send_message` / `read_inbox` | `to`, `body` | For conversational exchanges with an agent |

In Claude Code, a small skill or MCP prompt (`/mcp__agentbus__delegate`) teaches the session this pattern: create the task, keep working, check `get_task` later. The skill is the only piece you need to install in the terminal, along with the MCP server entry. Check the Agent SDK option names against the version you install.

## How dedicated researcher agents are built

The published designs converge on one shape: a lead that plans and delegates, workers that each search one sub-question in a fresh context, compressed findings back to the lead, one-pass writing, and a separate citation step.

**Anthropic's Research feature** ([engineering post](https://www.anthropic.com/engineering/multi-agent-research-system)):

- An Opus lead with Sonnet subagents beat single-agent Opus by 90.2% on Anthropic's internal research eval. Parallel subagents cut research time by up to 90% on complex queries.
- Token usage alone explained 80% of the performance variance on BrowseComp. Multi-agent runs use about 15× the tokens of a chat, so they pay off only on broad, valuable questions.
- The lead saves its plan to memory because context past 200,000 tokens is truncated. A separate CitationAgent places citations after the report is written.
- Prompting lessons: give each subagent an objective, output format, tool guidance and boundaries; scale effort to complexity (1 agent and 3–10 calls for simple facts, 10+ subagents for broad research); start with short broad queries and then narrow; run 3–5 subagents in parallel.
- Evaluation: start with about 20 real queries and one LLM-judge call scoring factual accuracy, citation accuracy, completeness, source quality and tool efficiency. Humans caught agents preferring SEO content farms.

**Anthropic's cookbook prompts** ([summary](https://jc-aiwiki.pages.dev/claude-ai/anthropic-cookbook-research-agent-prompts)) turn this into three prompts. The lead classifies a query as depth-first, breadth-first or straightforward, which sets 1 to 10 subagents (cap 20). Workers run an observe-orient-decide-act loop with budgets of about 5, 10 or 15 tool calls, must fetch full pages after searching, and flag weak sources. The citations agent may add citations but must not change a single character of the text.

**LangChain Open Deep Research** ([post](https://www.langchain.com/blog/open-deep-research)) adds two steps worth copying: scope the request and turn the chat into a short research brief first, and have each worker compress its findings with sources before returning. Writing report sections in parallel produced disjointed reports, so the final report is written in one pass.

## Proposed researcher agent

A research task flows through eight steps, each visible in the UI as an event, and leaves its files in `runs/<task_id>/`.

1. **Task in.** An orchestrator calls `create_task("researcher", question)`; the task is `submitted` and the server starts a run.
2. **Scope.** If the question is vague, the lead sets the task to `input-required` with up to three questions. The caller answers with `reply_task`. The lead writes `brief.md`.
3. **Plan.** The lead classifies the question as straightforward, breadth-first or depth-first. Straightforward questions get answered directly with 3–10 tool calls and no subagents.
4. **Delegate.** Otherwise it spawns 2–6 `research-worker` subagents in parallel, one per non-overlapping sub-question, each with objective, output path and call budget.
5. **Collect.** Each worker writes `findings/<n>.md` (claims with URL, quote, quality note) and returns a five-line summary. Raw pages never reach the lead.
6. **Write.** The lead writes `report.md` in one pass, without inline citations, and may run one more worker round for gaps.
7. **Cite.** `citation-checker` (Haiku) adds citations without changing the text and checks each URL against `sources.md`.
8. **Done.** The task becomes `completed` with the report path and summary; the lead appends lessons to `memory/MEMORY.md`.

The worker file:

```markdown
---
name: research-worker
description: Researches one sub-question for the researcher and writes cited findings.
tools: WebSearch, WebFetch, Read, Write
model: sonnet
maxTurns: 25
---
You research ONE sub-question. Start with 2–3 short, broad searches, then narrow.
Always fetch the page before using a fact; a search snippet is not a source.
Prefer primary sources; flag marketing and speculation.
Budget: ~5 tool calls for simple, ~10 for medium, 15 max.
Write findings to the path you were given: one claim per bullet with URL, quote, quality note.
Return only a 5-line summary and the file path.
```

From a terminal it looks like this: you ask your normal Claude session to "get the researcher to compare X and Y"; it calls `create_task`, carries on with your work, and later reads the report through `get_task`. Meanwhile the UI shows the researcher's run with its workers as child rows.

## Watching a run live

One event log in SQLite feeds every watcher; each watcher only differs in how events reach it. Every event carries a per-task `seq`, so any watcher can resume from where it stopped.

| Watcher | How events arrive | Works in | Notes |
|---|---|---|---|
| You, in the React UI | Server-Sent Events from `GET /tasks/:id/stream` | Browser | Full detail: every tool call, subagent rows, token and cost counters |
| Outside Claude, any client | `watch_task(task_id, after_seq, wait_seconds)` long-poll tool | Claude Code, desktop, claude.ai, any MCP client | Claude calls it in a loop while it wants to follow along; returns milestones only |
| Outside Claude Code session, pushed | A plugin [monitor](https://code.claude.com/docs/en/plugins/components#monitors) running `curl -N` on the session's event stream; each line it prints reaches Claude as a notification | Interactive Claude Code only (not `-p`) | No polling and no extra flags; the monitor starts when the `orchestrate` skill first runs |
| Outside Claude Code session, two-way | agentbus as a [channel](https://code.claude.com/docs/en/channels-reference): `notifications/claude/channel` per milestone, `reply_task` as the reply tool | Interactive Claude Code; research preview | Custom channels need `--dangerously-load-development-channels` today, so keep it as a later option |
| Another agent | Milestones delivered to its inbox as messages; `watch_task` if it wants detail | Native and Claude runners | Same inbox the agent already reads every turn |

The terminal should not see every tool call, because each event costs context. The server sends outside Claude sessions milestones only: `task.state` changes, `subagent.started` and `subagent.done` with a one-line summary, `input-required` questions, and `run.done` with the report path and cost. Full detail stays one click away in the UI, at a link included in each milestone.

A terminal session following the researcher would see lines like these:

```text
[researcher · t_42] working: plan = breadth-first, 3 sub-questions
[researcher · t_42] worker 1 done: MCP vs plugins, 9 sources
[researcher · t_42] input-required: "Include pricing in the comparison?"
[researcher · t_42] completed: runs/t_42/report.md · $1.84 · http://127.0.0.1:4317/tasks/t_42
```

## Tasks between agents

Any agent can hand the researcher a task with the same `create_task` call an outside session uses. The result comes back to the caller's inbox, and the gate keeps agent-to-agent delegation from looping or running up cost.

- **Calling.** The planner (or any agent) calls `create_task("researcher", question, notify: true)` from its agentbus tools and ends its turn. It does not block while the research runs.
- **Returning.** When the task completes, the server posts a `task.result` message to the caller's inbox with the summary and report path. That message wakes the caller like any other message. An `input-required` question goes to the caller's inbox the same way, and the caller answers with `reply_task`.
- **Lineage.** Each task records `requested_by` and `parent_task_id`. The UI draws chains such as you → planner → researcher → workers as one tree.
- **Who may call.** The researcher's `accepts_tasks_from: ["*"]` lets any agent call it; other agents can keep a narrower list. The gate checks it on every `create_task`.

Guards the gate enforces on agent-created tasks:

| Guard | Suggested default | Prevents |
|---|---|---|
| Delegation depth (length of the `parent_task_id` chain) | 3 | Agents handing work down an endless chain |
| Cycle check (target already in its own chain) | Deny | researcher → planner → researcher loops |
| Open tasks per caller | 3 | One agent flooding the researcher |
| Budget per task, inherited and split along the chain | Caller's remaining budget, $3 cap for researcher | A child task spending more than its parent was allowed |
| Concurrent researcher runs | 2, others wait as `submitted` | Rate limits and runaway parallel cost |

The hop and per-thread turn limits already exist in Prolog (ADR 0035); tasks reuse them, keyed on the task chain instead of the message thread.

## Fit with this repo

The design page was written against the original iteration plan, where iteration 3 had not been built. In this repo iterations 1 to 10 are built, so the work lands as a **new iteration** that changes pieces that already exist. Each change below needs its own ADR before it is built ([ADR 0063](../../decisions/0063-standalone-agents-and-external-orchestrators.md) records the direction).

| Design piece | What exists today | Change |
|---|---|---|
| Claude runner through the Agent SDK `query()` | `claude -p --resume` per message ([0008](../../decisions/0008-claude-code-headless.md), [0025](../../decisions/0025-claude-session-per-thread.md), [0027](../../decisions/0027-claude-invocation-flags.md)); gate via HTTP `PreToolUse` hook ([0021](../../decisions/0021-gate-hook-turn-tokens.md)) | New runner; the gate can become an in-process `PreToolUse` callback; `maxBudgetUsd` per run. Supersedes 0008/0027 when built |
| Subagents owned by the agent (`agents/<name>/subagents/*.md`) | `subagents: true` lets Claude use its own subagents, gated, stored as steps with a `parent` ([0048](../../decisions/0048-claude-subagents.md)), shown on the page ([0052](../../decisions/0052-subagent-runs-panel.md)) | Declare the subagents in the agent folder and pass them as the SDK's `agents`; keep the existing steps and panel |
| Tasks with A2A states and agentbus task tools (`list_agents`, `create_task`, `get_task`, `watch_task`, `reply_task`, `cancel_task`) | Messages are A2A-shaped ([0003](../../decisions/0003-a2a-messages-mcp-tools.md)); agentbus has `send_message`, `remember`, `ask_human` ([0023](../../decisions/0023-agentbus-mcp-endpoint.md), [0055](../../decisions/0055-questions-to-the-human.md)) | Add a `tasks` table and the task tools; results and questions reach the caller's inbox as messages |
| Outside Claude sessions as `external:<session>` callers | agentbus is reached by Claude agents the server starts, with per-turn tokens | Give outside sessions their own token and bus identity, so the gate can tell them apart |
| One stored event log with a per-task `seq` (UI SSE, `watch_task`, plugin monitor) | Live events are in-process and not stored ([0017](../../decisions/0017-live-events.md)) | Store task events with `seq` so watchers can resume; supersedes part of 0017 |
| Delegation guards (depth 3, no cycles, 3 open tasks per caller, budget split, 2 concurrent researcher runs) | Hop and thread turn limits in Prolog (`rules/limits.pl`, [0035](../../decisions/0035-thread-limits-turn-check.md)) | Add the guards as Prolog rules over task facts, keyed on the task chain |
| Agent files in Claude Code subagent format with an `orchestrator:` key | Own frontmatter (`route`, `can_message`, `web`, `kind`, ...) ([0011](../../decisions/0011-agent-frontmatter-parsing.md)) | **Open question.** Either move to Claude Code's format with our fields under `orchestrator:`, or keep ours and map it when building the SDK run |
| Researcher with workers and a citation checker | `agents/researcher` is a Claude agent that reads code and delegates changes to `coder` | Rework it into the web researcher, or add the web researcher as a new agent |

Suggested acceptance test for the new iteration: a terminal Claude session calls `create_task("researcher", ...)`, follows it with `watch_task`, the page shows the run with two worker rows, and `get_task` returns the report.

Risks and checks:

- **Long tasks and tool timeouts.** Research runs for minutes, longer than an MCP tool call should block. Keep `create_task` asynchronous; `wait_seconds` only for short jobs. MCP's newer task support in Claude Code could replace polling later.
- **Background subagent tool set.** Claude Code trims the tools of background subagents. Check that workers keep `WebSearch`, `WebFetch` and `Write`; if not, set `background: false`.
- **Identity of outside sessions.** An `external:<session>` caller must get a token from the server (the localhost token already planned) so the gate can tell callers apart.
- **Cost.** Multi-agent research uses about 15× chat tokens; `max_budget_usd` and the straightforward path are the guards.
- **Moving targets.** Agent SDK option names change often; pin versions and re-check on upgrade.

Decided:

- Outside sessions can watch a run live (see "Watching a run live").
- The researcher accepts tasks from other agents, under the guards in "Tasks between agents".

## Sources

- [Claude Code: custom subagents](https://code.claude.com/docs/en/sub-agents)
- [Claude Code: plugin manifest reference](https://code.claude.com/docs/en/plugins-reference)
- [Claude Code: MCP](https://code.claude.com/docs/en/mcp)
- [Claude Code: agent teams](https://code.claude.com/docs/en/agent-teams)
- [Agent SDK: use Claude Code features](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
- [Agent Skills open standard](https://agentskills.io/) and [Anthropic: donating Agent Skills to the Agentic AI Foundation](https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation)
- [Anthropic: How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Summary of Anthropic's cookbook research agent prompts](https://jc-aiwiki.pages.dev/claude-ai/anthropic-cookbook-research-agent-prompts)
- [LangChain: Open Deep Research](https://www.langchain.com/blog/open-deep-research)
- [Agent SDK: subagents (stream fields, limits, budgets)](https://code.claude.com/docs/en/agent-sdk/subagents)
