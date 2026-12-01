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

`run` without `--once` keeps polling until Ctrl-C. Options: `--thread <id>` (on `send` and `log`), `--limit <n>` (on `log`), `--db <path>` (default `data/agents.db`), `--agents <dir>` (default `agents/`).

## Web page

```sh
pnpm cli serve              # agent loop + page on 127.0.0.1:7777
```

Open the printed `http://127.0.0.1:7777/?token=...` URL. The page shows each agent's state, the threads, and the selected thread live as agents work; the box at the bottom posts as the human. The token changes on every start; open the new URL after a restart. Scripts can call the API with `Authorization: Bearer <token>` (`GET /api/agents`, `GET /api/log`, `POST /api/messages`, `GET /api/events`).

## Agents

Each folder under `agents/` is an agent: `agent.md` holds frontmatter (`model`, `can_message`, and `route` — `provider` by default) and the system prompt; `memory/MEMORY.md` holds notes the agent saves. Edits apply on the agent's next turn. Model aliases live in `config/models.json`.
