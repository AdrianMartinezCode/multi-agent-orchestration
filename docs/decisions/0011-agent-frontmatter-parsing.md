# 0011. Agent frontmatter: `yaml` package, hand-written split and validation

- Status: accepted
- Date: 2026-12-01

## Context

Each agent is a folder whose `agent.md` has YAML frontmatter (config) and a markdown body (system prompt). It is re-read on every turn, so parsing must be cheap and errors must say which file and which field are wrong. Options: `gray-matter` (popular, but old, bundles its own YAML parser and extra features), `yaml` plus a small split, or a schema library such as zod for validation.

## Decision

- Split the file ourselves: the first line must be `---`, the next `---` line closes the block, the rest is the body (trimmed). About 20 lines of code in `src/frontmatter.ts`.
- Parse the block with the `yaml` package (maintained, no dependencies, YAML 1.2).
- Validate by hand, only the keys iteration 1 uses: `name` (optional, defaults to the folder name), `model` (required unless the `Agent` constructor overrides it), `can_message` (optional list of strings, default `[]`). Unknown keys (`route`, `tools`, `subscribes`, `id`, ...) are accepted and ignored so later folders keep loading.
- Errors are `AgentConfigError` with `file` and `field`, and a message like `agents/writer/agent.md: "can_message" must be a list of agent ids`.
- The agent id is the folder name (not the frontmatter `id`).
- `memory/MEMORY.md` notes are one line each; a note written for a message id carries `<!-- msg:<id> -->` and is skipped if that marker is already present, so a replayed turn writes it once.

## Consequences

- One small dependency; no schema library until the frontmatter grows enough to need one (revisit when `tools`, `subscribes` and `route` are used).
- A bad `agent.md` throws on `load()`, which fails that agent's turn only; the loop (E5) decides how to report it.
- The memory marker is visible in the raw file but hidden when the markdown is rendered.
