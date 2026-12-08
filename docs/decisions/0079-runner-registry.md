# 0079. One `runner:` key, runner kinds own their frontmatter fields

- Status: accepted
- Date: 2026-12-08

## Context

[docs/research/agent-packages](../research/agent-packages/README.md) proposes letting an agent folder bring code and rules, not only markdown. Phase 1 is the base for the rest: today how an agent runs is two keys, `route: provider | claude-code` ([0020](0020-routes-and-dispatcher.md)) and, under `claude-code`, `runner: cli | sdk` ([0068](0068-agent-sdk-runner.md)), picked by a `ClaudeRunnerSwitch` behind the dispatcher's `claude-code` route. `src/frontmatter.ts` checks every key by hand in one function, and the rules about which key fits which runner (`skills` need `runner: sdk`, a claude-code agent needs a workspace, chains are for provider agents) are spread between it and `Agent.load()`. A key for the wrong runner (`bash:` on a native agent) is silently ignored. Adding a runner means touching the parser, the loader, the switch and the dispatcher.

## Decision

- **One key, `runner:`, names the runner kind**: `native` (our loop, a model from `config/models.json`), `claude-cli` (`claude -p`) or `claude-sdk` (the Agent SDK). Default `native`. The older form keeps working: `route: provider` → `native`, `route: claude-code` → `claude-cli`, plus `runner: sdk` → `claude-sdk`; `runner: cli | sdk` without `route: claude-code` is an error. `route:` next to a new name must match it. The repo's agents use the new form.
- **A runner kind is a table entry** in `src/agent-config/runners.ts`: its name, the route it belongs to (still the `route/2` gate fact and `spec.route`, so `gate.pl`, the page and workspaces are unchanged), the frontmatter fields only it reads, and its cross-field checks. Common fields (`name`, `description`, `model`, `kind`, `can_message`, `accepts_tasks_from`, `max_budget_usd`, `max_concurrent_tasks`) are read for every kind.
- **Fields are declared, not hand-coded**: `src/agent-config/fields.ts` has small readers (text, list, flag, one-of) and the field table. `parseAgentConfig` resolves the runner, reads the common fields and that kind's fields, and stops with `"bash" is read by runner claude-cli, claude-sdk, not native` for a key another kind reads. Keys no kind reads are still ignored ([0011](0011-agent-frontmatter-parsing.md)).
- **The dispatcher picks the runner by name**: `runners: Record<RunnerName, AgentRunner>`, looked up with `spec.runner` on every turn, so changing `runner:` applies on the next turn as before. `ClaudeRunnerSwitch` is removed.
- `AgentSpec` stays flat (`bash`, `web`, `effort`, ... next to each other) and gains `runner`. Nesting runner fields is not needed yet.

## Consequences

- A new runner kind is one table entry plus one entry in the dispatcher's map; phase 4 (an agent's own runner from `agent.ts`) adds entries the same way.
- A wrong-runner key is now an error instead of being ignored; an `agent.md` that had one stops loading until the key is removed.
- Two spellings exist for a while (`runner: claude-sdk` and `route: claude-code` + `runner: sdk`); the guide and templates show only the new one.
