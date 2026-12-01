# E4. Turn steps and agent details

Status: planned
Depends on: E0
Read first: [README decision 7](README.md), ADR [0017](../../decisions/0017-live-events.md), [0025](../../decisions/0025-claude-sessions.md), `src/loop.ts`, `src/claude/runner.ts`, `src/prolog/facts.ts`, `src/prolog/reach.ts`

## Goal

One button shows everything about an agent, including what its past turns did.

## Scope

- Schema: `turn_steps(message_id, seq, kind, data)` with `kind` `model_call` or `tool_call` (name, args, result, gate decision); written in the turn's commit by the native loop and the Claude runner (from the stream); released turns write nothing.
- `GET /api/agents/:id`: frontmatter and prompt, memory, rule facts about the agent (the facts from `agentFacts` for it, `reachable/2` targets, and which `rules/*.pl` files are loaded), sessions per thread, queued and claimed messages to it, pending approvals, its last N turns with their steps and audit rows.
- Details panel (opened from a button on each agent card): sections for definition, rules, sessions, pending, loop; turns expand into their steps.

## Acceptance

- [ ] Store test: a native turn with a tool call and a Claude turn (fake CLI) write their steps; a released turn writes none; steps survive reopening the store.
- [ ] API test: `GET /api/agents/:id` returns each section; an unknown agent is 404.
- [ ] Component test: the panel shows each section from a mocked response.

## ADRs to write

- Turn steps are stored (README decision 7).
