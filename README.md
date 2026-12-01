# multi-agent-orquestration

A local TypeScript environment where LLM agents, each a folder of markdown files, message each other through a durable SQLite queue. Every action goes through one gate. Design: [docs/architecture.md](docs/architecture.md).

## Quick start

Needs Node 24 and pnpm.

```sh
pnpm install
cp .env.example .env        # add OPENROUTER_API_KEY, or run Ollama and set `model: local` in agents/*/agent.md
pnpm check                  # typecheck, lint, tests (no model needed)
```

Send a message, run the agents, read what happened:

```sh
pnpm cli send planner "Write a haiku about message queues"
pnpm cli run --once         # runs turns until the queue is empty
pnpm cli log                # messages, denied actions, final answers
```

Example `log` output:

```
10:02:01  human   → planner  "Write a haiku about message queues"
10:02:04  planner → writer   "Draft a haiku about message queues, calm tone"
10:02:09  writer  → planner  "Messages wait in line / ..."
10:02:11  planner = output   "Final: Messages wait in line / ..."
```

`run` without `--once` keeps polling until Ctrl-C. `pnpm cli serve` runs the same loop plus a local HTTP API on `127.0.0.1:7777`; it prints a URL with a fresh token (the web page arrives later in iteration 2). Options: `--thread <id>` (on `send` and `log`), `--limit <n>` (on `log`), `--db <path>` (default `data/agents.db`), `--agents <dir>` (default `agents/`).

## Agents

Each folder under `agents/` is an agent: `agent.md` holds frontmatter (`model`, `can_message`) and the system prompt; `memory/MEMORY.md` holds notes the agent saves. Edits apply on the agent's next turn. Model aliases live in `config/models.json`.
