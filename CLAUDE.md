# CLAUDE.md

Guidance for Claude Code (and humans) working in this repository.

## Purpose

A local-only TypeScript environment for orchestrating multiple LLM agents. The goals:

- **Our own `Agent` class and loop.** We write the loop (claim message, build context, call model, run tools, save) ourselves. A library is used only for model calls.
- **Agents are folders of markdown files.** Each agent owns a folder (`agent.md` with frontmatter + system prompt, `memory/`, later `rules/`, `knowledge/`, `skills/`). Edits apply on the agent's next turn.
- **Agents message each other** through a durable SQLite-backed queue, never by calling each other directly.
- **Prolog rules later.** A single gate decides what each agent may do. It starts as a TypeScript function and moves to Prolog (swipl-wasm) in iteration 4.
- **Claude Code joins as an agent later.** In iteration 3, Claude Code runs headless as one more agent behind the same contract.

The full design is in [docs/architecture.md](docs/architecture.md). Design choices are recorded as ADRs in [docs/decisions/](docs/decisions/).

## Status

Documentation only. No code, no `package.json` yet. Next step: build iteration 1, epic by epic, following [docs/plan/iteration-1/](docs/plan/iteration-1/README.md) (start with E0).

## Planned stack

- TypeScript on Node
- pnpm
- Vitest
- SQLite via `better-sqlite3`
- An OpenAI-compatible client for OpenRouter and Ollama (plus a `FakeModel` for tests)

## Planned commands

- `pnpm check`: typecheck + lint + test. **Not set up yet.** Once it exists, run it before every commit.

## Rules

1. **Read `docs/` before changing anything.** Start with `docs/architecture.md`, then the relevant ADRs.
2. **Keep it simple and iterative.** Build only what the current iteration needs. Items on the deferred list stay deferred until a real need appears.
3. **Small commits.** One logical change per commit.
4. **Every design choice gets an ADR.** Add a new file in `docs/decisions/` using the template in `docs/decisions/README.md`. To change a past decision, write a new ADR that supersedes it rather than rewriting the old one.
