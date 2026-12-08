# Getting started

Install the project, connect a model, send the agents a message from the CLI and read what they did. Then pick the next guide from [the docs index](../README.md).

## Requirements

- **Node 24** or newer.
- **pnpm**. If it is not on your PATH, `corepack enable` provides it.
- **A model.** One of:
  - an [OpenRouter](https://openrouter.ai) API key (the default model is a free one), or
  - [Ollama](https://ollama.com) running locally (the `local` alias uses `qwen3:8b`).
- Optional: **Claude Code** installed and logged in, for the Claude-backed agents (`coder`, `researcher`). See [Claude Code agents](claude-code-agents.md).

## Install and check

```sh
pnpm install
cp .env.example .env        # add OPENROUTER_API_KEY, or set OLLAMA_BASE_URL
pnpm check                  # typecheck, lint, page build and tests; no model needed
```

To use Ollama only, set `model: local` in `agents/planner/agent.md`, `agents/writer/agent.md` and `agents/monitor/agent.md`.

Check that one real model call works:

```sh
pnpm smoke:model            # or: pnpm smoke:model local
```

## First run

Send a message, run the agents until the queue is empty, and read the log:

```sh
pnpm cli send planner "Write a haiku about message queues"
pnpm cli run --once
pnpm cli log
```

Example `log` output:

```
10:02:01  human   → planner  "Write a haiku about message queues"
10:02:04  planner → writer   "Draft a haiku about message queues, calm tone"
10:02:09  writer  → planner  "Messages wait in line / ..."
10:02:11  planner = output   "Final: Messages wait in line / ..."
```

`planner` delegated to `writer` through the queue, and the gate allowed it because `planner`'s frontmatter says `can_message: [writer, ...]`. A denied action shows in the log as `denied by <rule>`.

`run` without `--once` keeps polling until Ctrl-C. Common options:

| Option | On | Meaning |
| --- | --- | --- |
| `--thread <id>` | `send`, `log` | Use or show one thread. |
| `--limit <n>` | `log` | Show the last `n` entries. |
| `--db <path>` | all | Database file (default `data/agents.db`). |
| `--agents <dir>` | all | Agents folder (default `agents/`). |
| `--parallel <n>` | `run`, `serve` | Turns run at once (default 4). |
| `--models <file>` | `run`, `serve`, `models` | Model catalog (default `config/models.json`). |

For the web page instead of the CLI, run `pnpm build:web` once, then `pnpm cli serve`. See [The web page](web-page.md).

## Agents

Each folder under `agents/` is an agent:

- `agent.md`: YAML frontmatter (model, who it may message, runner, kind, permissions) and the system prompt below it.
- `memory/MEMORY.md`: notes the agent saves with its `remember` tool.

The files are read again on every turn, so an edit applies on the agent's next turn without a restart. The agents in this repo:

| Agent | Runs on | Does |
| --- | --- | --- |
| `planner` | model catalog | Takes a human request, hands writing to `writer` and code to `coder`, returns the answer. |
| `writer` | model catalog | Writes the text `planner` asks for. |
| `monitor` | model catalog | Answers scheduled check-ins; passes human requests to `planner`. |
| `coder` | Claude Code | Makes small code changes in its own git worktree. |
| `researcher` | Claude Agent SDK | Web research with its own subagents; returns a cited report. |

**Kinds.** `kind: static` (the default) runs one turn of the agent at a time, whatever the thread. `kind: instantiated` runs one instance per thread, so threads run in parallel: a reply reaches the instance already working in that thread, and a new thread starts a new one.

To add your own agent, follow [Adding an agent](adding-an-agent.md).

## Models

`config/models.json` is the model catalog ([ADR 0062](../decisions/0062-providers-chains-routers.md)):

- **providers**: OpenAI-compatible endpoints and the environment variable holding each key. OpenRouter and Ollama are built in; Groq, Cerebras and Gemini are configured.
- **models**: aliases such as `default` and `local`, with optional `context` size (shown on the page) and rate `limits`.
- **chains**: fallback lists such as `free`. A chain skips a model whose key is missing, that is cooling down after a rate limit, or that is over its limits, and records every attempt.
- **routers**: pick a chain by task, for example long inputs to a long-context model and code questions to a code model.

An agent's `model:` names an alias, a chain, a router, or an inline list (`[groq-oss, default]`). `pnpm cli models` prints the catalog and what each agent uses.
