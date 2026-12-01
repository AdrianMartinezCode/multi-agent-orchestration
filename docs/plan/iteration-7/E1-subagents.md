# E1. Claude subagents through the gate

Status: planned
Depends on: none
Read first: [README decisions 2, 3, Things to verify](README.md), ADR [0021](../../decisions/0021-gate-hook-turn-tokens.md), [0022](../../decisions/0022-code-tool-rules.md), [0039](../../decisions/0039-tainted-threads.md), [0045](../../decisions/0045-turn-steps-agent-details.md), `rules/gate.pl`, `src/claude/stream.ts`, `src/claude/runner.ts`

## Goal

A Claude agent that may use subagents does so under the same gate, and what the subagent did is stored with the turn.

## Scope

- Probe first (README "Things to verify"); record the answers. If hooks do not cover subagent tool calls, stop here: keep the tool denied, write the ADR, and drop E2.
- Frontmatter `subagents: true|false` (default false) → fact `subagents(Agent)`.
- `rules/gate.pl`: `subagent_allowed/1` for the subagent tool (`allow` with `subagents(A)`, else `deny`), before `default_deny/0`; `risky/1` includes it, so it asks in a tainted thread.
- Stream parser: lines with `parent_tool_use_id` are kept as subagent events (reply text, tool use) carrying `parent`; they do not count as the main agent's model rounds.
- Steps: `TurnStep` gains optional `parent`; the runner and the hook record subagent replies and gated tool calls with it (the hook learns the parent from the stream or the tool-use id).
- Live events: `model_call` and `tool_result` gain optional `parent`.
- System prompt line for Claude agents with `subagents: true`, if the probe shows it helps.

## Acceptance

- [ ] Gate cases: subagent tool allowed with `subagents(A)`, denied without, asks in a tainted thread.
- [ ] Parser test with recorded subagent lines (from the probe): kept with `parent`, main rounds unchanged.
- [ ] Runner test with the fake CLI: a subagent's Bash call goes through `/gate`, a denied one is audited, and the stored steps carry `parent`.

## ADRs to write

- Subagents are opt-in and gated (README decision 2), with the probe's answers.
- Subagent activity is part of the parent's turn (README decision 3).
