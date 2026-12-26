# multi-agent-orchestration

A local TypeScript environment for running a team of LLM agents that work together. Each agent is a folder of markdown files. Agents talk to each other through a durable SQLite queue, and every action they take is checked by one gate written in Prolog. Claude Code runs as one more agent behind the same contract, and your own Claude sessions (terminal or Desktop) can hand the agents tasks and watch them run live.

It is an experimental project, built in small iterations with every design choice written down as an ADR. It runs on your machine only.

![A thread on the web page: team ui building the Gate page, with its cost against the budget, the agents that took part and the builder's report](docs/images/thread.png)

## Why

Most agent frameworks hide the loop. This project writes its own, so every part stays visible and editable:

- **Agents are files.** An agent is `agents/<name>/agent.md` (frontmatter plus a system prompt) and a `SOUL.md` for its voice. It can also bring skills, knowledge, subagents, Prolog rules and its own tools (`agent.ts`). Edit a file and the change applies on the agent's next turn. What an agent learns goes to its notes in `data/memory/<agent>/`, by role and by project, git-ignored.
- **Agents never call each other.** They send messages and tasks through a queue that survives crashes, so every exchange is stored, replayable and visible.
- **One gate decides.** Who may message whom, which commands and edits an agent may run, how deep delegation may go and how much it may spend: all of it is Prolog in `rules/`, reloaded on save, layered core, then team, then agent. Frontmatter becomes Prolog facts, so a new agent needs no Prolog. If the rules break, the gate fails closed, and any decision can be traced back to the clauses that made it.
- **You stay in the loop.** Risky actions ask for approval, agents can ask you questions with options, your feedback on a result becomes a memory note the rated agent reviews, and a web page shows every thread, task, tool call, note, gate decision and cost as it happens.

## How it works

```mermaid
flowchart LR
  human([You: CLI or web page]) -->|message| queue[(SQLite queue)]
  ext([Your Claude session]) -->|create_task| bus[agentbus MCP]
  bus --> queue
  queue -->|claim| loop[Agent loop]
  loop -->|runner: native| model[Model catalog<br/>OpenRouter, Ollama, Groq...]
  loop -->|runner: claude-sdk| claude[Claude Code / Agent SDK<br/>in its own git worktree]
  loop -. every action .-> gate{{Prolog gate<br/>rules/*.pl}}
  claude -. every tool call .-> gate
  loop -->|send_message, create_task| queue
  loop -->|events| page[Web page, SSE]
```

One turn: the loop claims a message, builds the context (the agent's prompt, soul, its notes for the project, team and the thread so far), calls the model, asks the gate about each tool call, runs the allowed ones, and commits the turn and any new messages in one transaction. See [docs/architecture.md](docs/architecture.md).

## The agents in this repo

Nineteen agents, all Claude-backed, grouped in teams. Each has skills adapted from [skills.sh](https://skills.sh) (MIT, Apache-2.0 or ISC, with attribution), and a finish step that saves a note when it learned something worth keeping. A message to `team:<id>` goes to that team's lead.

| Team | Lead | Members | Does |
| --- | --- | --- | --- |
| `dev` | `lead` | `scout`, `architect`, `builder`, `reviewer`, `debugger`, `planner`, `verifier` | Takes a code change from request to a reviewed branch. Three workflows: `dev-change` (spec, your approval, tests-first build, validated review, one fix round), `verify-change` (a verification loop: build, then fresh-context checks until they pass, at most 3 rounds) and `adaptive-change` (the `planner` sizes the change and builds a plan to fit it, from one step to many). |
| `ml` | `ml-planner` | `data-generator`, `data-curator`, `ml-engineer`, `model-evaluator` | Trains a model toward a stated goal, one change per experiment, with your approval at three gates. The held-out test set is read once, by the evaluator. |
| `ui` | `ui-lead` | `ux-evaluator`, `ui-designer` | Audits and redesigns a web page from real screenshots (headless browser, local dev server), then hands the design to `builder` and checks the branch. |
| none | | `researcher`, `ops`, `feedback` | `researcher` writes cited reports with its own subagents. `ops` answers questions about this system, finds stuck tasks, and ships reviewed changes to it. `feedback` triages feedback on task results into memory notes, reviewed by the rated agent, or system changes, approved by the human. |

![The Agents tab: agents grouped by team, with the workflow steps each one does, its model, who it takes tasks from and who it hands tasks to](docs/images/agents.png)

## Features

- **Native agents** on any OpenAI-compatible provider, with fallback chains and task routers across models ([guide](docs/guides/getting-started.md#models)).
- **Claude Code agents** that run headless in their own git worktree through the Agent SDK or the CLI, with their own subagents and skills, every tool call gated ([guide](docs/guides/claude-code-agents.md)).
- **Tasks** that agents and your own Claude sessions hand to each other, with budgets split down the chain, a task tree you can answer or cancel anywhere in, and a live event log ([guide](docs/guides/tasks-and-orchestrators.md)).
- **Teams** with a lead that routes work to its members ([guide](docs/guides/teams.md)), and **workflows**: folders of markdown a lead follows. A workflow is a fixed sequence, a **verification loop** (a maker and fresh-context verifiers, repeated until they pass or a round limit is hit) or **adaptive** (a planner sizes a stored, versioned plan to the task from a library of steps) ([guide](docs/guides/workflows.md)).
- **Capabilities** an agent declares in its frontmatter: a headless browser, or a dev server started in its worktree ([guide](docs/guides/capabilities.md)).
- **Prolog gate** with message permissions, hop and turn limits, delegation guards, approvals, rules per feature, team and agent with strengths (`default`, `firm`, `invariant`), and recorded proof trees that explain each decision ([guide](docs/guides/rules-and-approvals.md)).
- **Scoped memory**: each agent's notes by role and by project, loaded selectively and read with `recall`; your own Claude Code notes shown beside them, read-only ([guide](docs/guides/memory.md)).
- **Feedback** on finished tasks: a rating and a comment that the `feedback` agent turns into a memory note, which the rated agent reviews (you decide when it is unsure), or a system change you approve ([guide](docs/guides/feedback.md)).
- **Project plugins**: another repo carries its own agents, teams and workflows in `.agentbus/`, and this server loads it without a restart, added from the CLI or from your Claude session ([guide](docs/guides/plugins.md)).
- **Webhooks and schedules** that wake agents, webhook content treated as untrusted ([guide](docs/guides/outside-events.md)).
- **Web page** (React) with threads, tasks, workflows, agents, memory, gate decisions, metrics and a read-only database view, all live over SSE ([guide](docs/guides/web-page.md)).

## The web page

`pnpm cli serve` serves the page on `127.0.0.1:7777`. The views are in the nav on the left, and every view has its own address (`/threads/<id>`, `/tasks/<id>`, `/workflows/<name>`, `/agents/<id>`, `/memory?agent=<id>`, `/gate/decisions/<id>`, `/metrics`), so reload, Back and shared links work. The screenshots here are from a real local run.

**Tasks** is a tree: a task, the subtasks its agent handed out, their state and spend against each budget. Pick one to read what was asked, every run and the result.

![The Tasks view: a team:ui task with its builder and ux-evaluator subtasks, each against its budget, and the task's full brief](docs/images/tasks.png)

**Workflows** draws each workflow by its kind, with every run, where it is now and its cost. A verification loop shows the maker, the verifiers side by side and the way back, then each run's rounds with a verdict per verifier and the findings sent back.

![The Workflows view: the verify-change loop, builder then two verifiers, and a real run that failed review in round 1 and passed in round 2 of 3](docs/images/workflow-loop.png)

An adaptive workflow shows each run's plan: the size the planner chose and why, its approval, progress, the steps grouped by stage (parallel steps side by side) and every revision with its reason, then the step library it picks from.

![The Workflows view: the adaptive-change workflow and a real run sized large by the planner, with its rationale, the risks it named and stage 1](docs/images/workflow-adaptive.png)

**Memory** shows what agents have noted, by project or by agent: role notes for every project, then each project's topics, with `always loaded` marking the ones read in every prompt. By project, your own Claude Code notes for that repo sit beside them, read-only.

![The Memory view by agent: builder's notes for this repo, topic by topic](docs/images/memory.png)

**Gate** lists every decision (asks and denials by default) and opens one as a trace: the five layers that decided it (core rule, team, agent, taint, grant), then the Prolog proof tree, goal by goal, with each clause's file and line and the facts in force. **Explain an action** runs any action term against the current rules, and **Rules** browses them by core, feature, team and agent.

![The Gate view: a builder command denied by the agent's own cp_in_worktree rule, its layers and the proof tree](docs/images/gate.png)

**Metrics** adds up cost, turns, failures, tokens and turn time over a window, with failures and the budgets closest to their limit.

![The Metrics view: cost per 30 minutes over a day, failures and budgets](docs/images/metrics.png)

Pending approvals and questions collect under **Needs you** at the bottom left; answer them there, from the CLI or through the API.

## Quick start

Needs Node 24, pnpm (`corepack enable pnpm` if you don't have it), and Claude Code logged in (`claude` on the PATH): the agents in `agents/` are Claude agents. Native agents you add use an [OpenRouter](https://openrouter.ai) key or a local [Ollama](https://ollama.com).

```sh
pnpm install
cp .env.example .env        # optional: OPENROUTER_API_KEY for native agents
cp user/README.md user/USER.md   # optional: your preferences, read by every agent
pnpm check                  # typecheck, lint, page build and tests; no model needed
```

Look around first without a model or an API key (seeded threads, a question, an approval and failures; Claude agents played by a script, so nothing costs money):

```sh
pnpm sandbox:live           # open the URL written to data/sandbox/url
```

Ask an agent something, run it, read what happened (a real Claude run, a few cents):

```sh
pnpm cli send scout "Where does a task's first message get its body?"
pnpm cli run --once
pnpm cli log
```

Or run the server and use the page:

```sh
pnpm build:web
pnpm cli serve              # open the printed http://127.0.0.1:7777/?token=... URL
```

To hand tasks to the agents from your own Claude Code session, run `pnpm cli external add <name>` and follow the `claude mcp add` command it prints ([guide](docs/guides/tasks-and-orchestrators.md)).

More in [Getting started](docs/guides/getting-started.md).

## Documentation

| Read | For |
| --- | --- |
| [Getting started](docs/guides/getting-started.md) | Install, models, the CLI, the agents in this repo |
| [The web page](docs/guides/web-page.md) | The page, its HTTP API, sandboxes |
| [Claude Code agents](docs/guides/claude-code-agents.md) | Runners, worktrees, subagents, the researcher |
| [Tasks and outside sessions](docs/guides/tasks-and-orchestrators.md) | Handing agents tasks from Claude Code or Desktop |
| [Teams](docs/guides/teams.md) and [Workflows](docs/guides/workflows.md) | Leads, members, and the procedures they follow |
| [Memory](docs/guides/memory.md) and [Feedback](docs/guides/feedback.md) | What agents remember, and how your ratings change it |
| [Capabilities](docs/guides/capabilities.md) | The browser and dev server an agent can declare |
| [Rules, approvals and questions](docs/guides/rules-and-approvals.md) | The Prolog gate, decision traces and the human in the loop |
| [Webhooks and schedules](docs/guides/outside-events.md) | Waking agents from outside |
| [Adding an agent](docs/guides/adding-an-agent.md) | Designing and wiring a new agent |
| [Architecture](docs/architecture.md) | The design as a whole |
| [Decisions](docs/decisions/README.md) | Every design choice, one ADR each |

The full map is in [docs/README.md](docs/README.md).

## Project layout

```
agents/      one folder per agent (agent.md, SOUL.md, skills/, subagents/, rules/, agent.ts)
teams/       one folder per team (team.md: lead, members, workflows, rules/)
workflows/   shared workflows, folders of markdown
rules/       the Prolog gate (core/, features/, lib/)
config/      model catalog (models.json), webhooks and schedules
shared/      code agents import from their agent.ts, and shared skills
user/        your preferences (USER.md, git-ignored; template in README.md)
src/         hexagonal: core/ (domain, app), ports/, adapters/, features/, main/
web/         the React page
plugin/      the agentbus Claude Code plugin for outside sessions
scripts/     sandboxes, fakes and seeds for running without models
test/        Vitest unit tests and browser e2e
docs/        architecture, guides, decisions, plans, research
```

## Status

Iterations 1 to 12 are built: the durable queue and gate, the page, Claude Code agents, the Prolog gate, approvals and outside events, the React page, instances and metrics, model chains and routers, tasks and outside orchestrators, and teams. On top of them came agent packages (code, rules and events per agent), capabilities, workflows (sequences, verification loops and adaptive plans) and the UI team. Since then: scoped memory and feedback, skills for every agent, a full hexagonal layout of `src/`, gate rules by feature, team and agent with strengths, and decision traces with a Gate page. The page rework of iteration 9 continues. Each iteration has a plan in [docs/plan/](docs/plan/). Expect breaking changes: the database schema, frontmatter fields and APIs still move between iterations.

## Security

This is a local tool. Read this before running it:

- The server binds to `127.0.0.1` only, and the page and API need a token that changes on every start.
- Claude Code agents run real commands and edits on your machine, limited by the gate and by their git worktree. A `bash:` prefix that runs code (such as `node`) can still reach outside the worktree, so keep those lists short.
- Claude Code agents use your Claude subscription, and native agents use your provider keys. Task budgets cap Agent SDK runs, not the others.
- Webhook content is passed to agents as untrusted data, and risky actions in those threads ask for your approval. A schedule's body is read as your instruction and does not taint its thread; denials and rules that always ask still apply ([ADR 0189](docs/decisions/0189-schedules-do-not-taint.md)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Read [docs/architecture.md](docs/architecture.md) and the relevant ADRs before changing anything; every design choice gets a new ADR.

## License

[MIT](LICENSE)
