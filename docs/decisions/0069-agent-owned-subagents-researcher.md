# 0069. Agents own named subagents in `subagents/`; the researcher becomes a web researcher

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) gives the researcher its own helpers (`research-worker`, `citation-checker`) that run inside its run and are never addressable on the bus. Today `subagents: true` ([0048](0048-claude-subagents.md)) only lets a Claude agent use whatever subagents Claude Code has built in. The human decided to keep our `agent.md` format ([0011](0011-agent-frontmatter-parsing.md)) and to turn `agents/researcher`, which read code and delegated changes, into the web researcher; `planner` and `coder` cover code.

## Decision

- **`subagents:` takes a list of names** as well as `true`/`false`. A list implies `true` and loads `agents/<agent>/subagents/<name>.md` for each name, read fresh with the agent on every turn. A missing or broken file is an error in the agent's spec, like a broken `agent.md`.
- **Subagent files use Claude Code's subagent format**, since only the SDK reads them: frontmatter `name` (must match the file), `description` (required), `tools` (a comma-separated string or a list), `model`, `maxTurns`, `effort`; the body is the prompt. They become the SDK's `agents` option, so they run inside the agent's run with their own context and report through the stream as before.
- **Named subagents need `runner: sdk`** ([0068](0068-agent-sdk-runner.md)); with the CLI runner the spec fails to load with that reason.
- **The gate allows only the agent's own subagents.** The action of an `Agent`/`Task` call carries its `subagent_type` (`tool(Agent, subagent(Type))`); with named subagents, `subagent_allowed/1` allows only a listed type (fact `named_subagent/2`), so the built-in ones are denied. `subagents: true` keeps allowing any type. A subagent's own tool calls are gated as the agent's, unchanged.
- **The researcher** (`agents/researcher`): `route: claude-code`, `runner: sdk`, `model: opus`, `effort: high`, `web: true`, `kind: instantiated`, `subagents: [research-worker, citation-checker]`, `accepts_tasks_from: ["*"]`, `max_budget_usd: 3`, `max_concurrent_tasks: 2`, no Bash. Its prompt follows the research doc's eight steps (scope with `update_task` if vague, plan, delegate 2–6 workers in parallel, collect compressed findings, write once, cite, finish), writing everything under `runs/<task id>/` in its worktree. `research-worker` (Sonnet, `WebSearch`, `WebFetch`, `Read`, `Write`, 25 turns) researches one sub-question into a findings file; `citation-checker` (Haiku, `Read`, `Write`, `WebFetch`) adds citations to the report without changing its text. It no longer messages `coder`; `coder` no longer messages it.

## Consequences

- An agent's helpers are part of its folder, versioned with it, and invisible to the bus and to other agents.
- The researcher can be handed tasks by anyone and runs at most two at once, each capped at $3 of reported cost.
- Its reports stay in its worktree under `runs/<task id>/`; the task's result says where.
- Claude Code's own subagents are not available to an agent that names its own; add them to the list if needed.
