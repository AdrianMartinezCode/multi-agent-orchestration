# E1. Claude subagents through the gate

Status: done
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

- [x] Gate cases: subagent tool allowed with `subagents(A)`, denied without, asks in a tainted thread.
- [x] Parser test with recorded subagent lines (from the probe): kept with `parent`, main rounds unchanged.
- [x] Runner test with the fake CLI: a subagent's Bash call goes through `/gate`, a denied one is audited, and the stored steps carry `parent`.

## ADRs to write

- [0048](../../decisions/0048-claude-subagents.md): both README decisions 2 (opt-in and gated, with the probe's answers) and 3 (part of the parent's turn), in one ADR, since one change carries both.

## As built

- **Probe (Claude Code 2.1.333):** answers in [ADR 0048](../../decisions/0048-claude-subagents.md#context).
  - The hook covers a subagent's tool calls under the same token, so E2 stays in.
  - The tool is `Agent`.
  - The hook body adds `agent_id` and `agent_type`.
  - `task_started` links `task_id` to the parent `tool_use_id`.
  - `--forward-subagent-text` is needed to see a subagent's text.
- **Code:**
  - `subagents` frontmatter, shown in the agent details panel through the facts.
  - `subagents/1` in `src/prolog/facts.ts`.
  - `subagent_tool/1` and `subagent_allowed/1` in `rules/gate.pl`; the subagent tool is in `risky/1`.
  - `task_started` and subagent replies with `parent` in `src/claude/stream.ts`.
  - Per-subagent rounds, `turn.tasks` and `resolveParents` in `src/claude/runner.ts`.
  - `parent` and `id` on hook steps and events in `src/server/gate-route.ts`.
  - `parent` on `TurnStep` and the live events.
  - `--forward-subagent-text` and a prompt line in `src/claude/args.ts`.
  - The demo `coder` has `subagents: true`.
- **Fake CLI:** a `subagent` step calls the hook for `Agent`, then prints `task_started` (after the inner steps with `late`), the subagent's lines and its hook calls with `agent_id`, then `task_notification`.
- **Tests:**
  - Gate cases: `Agent` allowed and denied, `Task` denied, asks in a tainted thread.
  - Parser cases from the recorded shapes.
  - Runner, with the fake CLI: the subagent's `ls` is allowed and `git push` denied, both audited, steps nested by `parent`, and the main rounds unchanged. `task_started` arriving late is resolved, and without `subagents` only the `Agent` call happens and is denied.
  - Frontmatter, facts and args.
- **Real run (`serve`, real Claude Code):**
  - `coder` asked to have a subagent run `ls` and `git push`. The log shows `✓ Agent`, `✓ Bash ls`, `✗ Bash denied by bash_allowed "git push"`. The details steps are: Agent (`subagent_allowed/1`), the subagent's replies (rounds 1 and 2), and both Bash calls with `parent` set to the Agent call's id.
  - With `--forward-subagent-text`, the subagent's replies carry text ("I will run `ls` …").
- **Not yet:** the page shows a subagent's replies and calls like the agent's own, and the transcript gets their `model_call` events as rounds. E2 nests them.
