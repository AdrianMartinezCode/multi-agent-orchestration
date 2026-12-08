# multi-agent-orchestration

A local TypeScript environment for running several LLM agents that work together. Each agent is a folder of markdown files. Agents message each other through a durable SQLite queue, and every action they take is checked by one gate written in Prolog. Claude Code joins as one more agent behind the same contract, and outside Claude sessions can hand the agents tasks and watch them run live.

It is an experimental project, built in small iterations with every design choice written down. It runs on your machine only.

## Why

Most agent frameworks hide the loop. This project writes its own, to keep every part visible and editable:

- **Agents are files, not code.** An agent is `agents/<name>/agent.md` (frontmatter plus a system prompt) and its `memory/`. Edit the file and the change applies on the agent's next turn.
- **Agents never call each other.** They send messages through a queue that survives crashes, so every exchange is stored, replayable and visible.
- **One gate decides.** Who may message whom, which shell commands and edits a Claude agent may run, how deep delegation may go: all of it is Prolog rules in `rules/`, reloaded on save. If the rules break, the gate fails closed.
- **The human stays in the loop.** Risky actions can ask for approval, agents can ask you questions, and a web page shows every thread, turn, tool call and cost as it happens.

## How it works

```mermaid
flowchart LR
  human([You: CLI or web page]) -->|message| queue[(SQLite queue)]
  ext([Outside Claude session]) -->|create_task| bus[agentbus MCP]
  bus --> queue
  queue -->|claim| loop[Agent loop]
  loop -->|context + tools| model[Model catalog<br/>OpenRouter, Ollama, Groq...]
  loop -->|runner: claude-sdk| claude[Claude Code / Agent SDK<br/>in its own git worktree]
  loop -. every action .-> gate{{Prolog gate<br/>rules/*.pl}}
  claude -. every tool call .-> gate
  loop -->|send_message| queue
  loop -->|events| page[Web page, SSE]
```

One turn: the loop claims a message, builds the context (the agent's prompt, its memory, the thread so far), calls the model, asks the gate about each tool call, runs the allowed ones, and commits the turn and any new messages in one transaction. See [docs/architecture.md](docs/architecture.md).

## Features

- **Native agents** on any OpenAI-compatible provider, with fallback chains and task routers across free models ([guide](docs/guides/getting-started.md#models)).
- **Claude Code agents** that run headless in their own git worktree, through the CLI or the Agent SDK, with their own subagents, every tool call gated ([guide](docs/guides/claude-code-agents.md)).
- **Prolog gate** with message permissions, hop and turn limits, delegation guards, and approvals ([guide](docs/guides/rules-and-approvals.md)).
- **Development agents** in `agents/`: `scout`, `architect`, `builder`, `reviewer`, `debugger`, `lead`, `researcher` and `ops` (operates this system), each returning a fixed result (a code map, a spec, a tested branch, validated findings, a root cause and fix, a cited report) ([guide](docs/guides/getting-started.md#agents)).
- **Tasks** that agents and outside Claude sessions (terminal, Desktop) hand to each other, followed live ([guide](docs/guides/tasks-and-orchestrators.md)).
- **Web page** (React) with threads, the subconversation tree, agent details, per-turn tokens and cost, and a read-only database view ([guide](docs/guides/web-page.md)).
- **Webhooks and schedules** that wake agents, with their content treated as untrusted ([guide](docs/guides/outside-events.md)).

## Quick start

Needs Node 24, pnpm, and Claude Code logged in (`claude` on the PATH): the agents in `agents/` are Claude agents. Native agents you add use an [OpenRouter](https://openrouter.ai) key or a local [Ollama](https://ollama.com).

```sh
pnpm install
cp .env.example .env        # optional: OPENROUTER_API_KEY for native agents
pnpm check                  # typecheck, lint, page build and tests; no model needed
```

Ask an agent something, run it, read what happened (a real Claude run, a few cents):

```sh
pnpm cli send scout "Where does a task's first message get its body?"
pnpm cli run --once
pnpm cli log
```

Or use the web page:

```sh
pnpm build:web
pnpm cli serve              # open the printed http://127.0.0.1:7777/?token=... URL
```

To look around without a model or an API key, run `pnpm sandbox:demo` and open the URL written to `data/sandbox/url`.

More in [Getting started](docs/guides/getting-started.md).

## Documentation

| Read | For |
| --- | --- |
| [Getting started](docs/guides/getting-started.md) | Install, models, the CLI, the agents in this repo |
| [The web page](docs/guides/web-page.md) | The page, its HTTP API, sandboxes |
| [Claude Code agents](docs/guides/claude-code-agents.md) | `runner: claude-sdk`, worktrees, runners, the researcher |
| [Rules, approvals and questions](docs/guides/rules-and-approvals.md) | The Prolog gate and the human in the loop |
| [Tasks and outside sessions](docs/guides/tasks-and-orchestrators.md) | Handing agents tasks from Claude Code or Desktop |
| [Webhooks and schedules](docs/guides/outside-events.md) | Waking agents from outside |
| [Adding an agent](docs/guides/adding-an-agent.md) | Designing and wiring a new agent |
| [Architecture](docs/architecture.md) | The design as a whole |
| [Decisions](docs/decisions/README.md) | Every design choice, one ADR each |

The full map is in [docs/README.md](docs/README.md).

## Project layout

```
agents/      one folder per agent (agent.md, memory/, subagents/)
rules/       the Prolog gate (gate.pl, reach.pl, limits.pl)
config/      model catalog (models.json), webhooks and schedules
src/         server, loop, store, gate, runners, CLI
web/         the React page
plugin/      the agentbus Claude Code plugin for outside sessions
scripts/     sandboxes, fakes and seeds for running without models
test/        Vitest unit tests and browser e2e
docs/        architecture, guides, decisions, plans, research
```

## Status

Iterations 1 to 11 are built; the page rework of iteration 9 continues. Iteration 11 added tasks, outside orchestrators, the Agent SDK runner and the researcher. Each iteration has a plan in [docs/plan/](docs/plan/). Expect breaking changes: the database schema, frontmatter fields and APIs still move between iterations.

## Security

This is a local tool. Read this before running it:

- The server binds to `127.0.0.1` only, and the page and API need a token that changes on every start.
- Claude Code agents run real commands and edits on your machine, limited by the gate and by their git worktree. A `bash:` prefix that runs code (such as `node`) can still reach outside the worktree, so keep those lists short.
- Claude Code agents use your Claude subscription, and native agents use your provider keys. Task budgets cap Agent SDK runs, not the others.
- Webhook and schedule content is passed to agents as untrusted data, and risky actions in those threads ask for your approval.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
