# E4. Turn steps and agent details

Status: done
Depends on: E0
Read first: [README decision 7](README.md), ADR [0017](../../decisions/0017-live-events.md), [0025](../../decisions/0025-claude-sessions.md), `src/loop.ts`, `src/claude/runner.ts`, `src/prolog/facts.ts`, `src/prolog/reach.ts`

## Goal

One button shows everything about an agent, including what its past turns did.

## Scope

- Schema: `turn_steps(message_id, seq, kind, data)` with `kind` `model_call` or `tool_call` (name, args, result, gate decision); written in the turn's commit by the native loop and the Claude runner (from the stream); released turns write nothing.
- `GET /api/agents/:id`: frontmatter and prompt, memory, rule facts about the agent (the facts from `agentFacts` for it, `reachable/2` targets, and which `rules/*.pl` files are loaded), sessions per thread, queued and claimed messages to it, pending approvals, its last N turns with their steps and audit rows.
- Details panel (opened from a button on each agent card): sections for definition, rules, sessions, pending, loop; turns expand into their steps.

## Acceptance

- [x] Store test: a native turn with a tool call and a Claude turn (fake CLI) write their steps; a released turn writes none; steps survive reopening the store.
- [x] API test: `GET /api/agents/:id` returns each section; an unknown agent is 404.
- [x] Component test: the panel shows each section from a mocked response.

## ADRs to write

- [0045](../../decisions/0045-turn-steps-agent-details.md): turn steps are stored (README decision 7), with the agent details endpoint and panel.

## As built

- **Types and store:**
  - `src/steps.ts` defines `TurnStep`.
  - `src/store/steps.ts` has `SqliteSteps` (`store.steps.save` and `forMessage`).
  - `src/store/agent-details.ts` has `agentActivity` (`store.activity(agent, turnLimit = 20)`): sessions, pending messages, turns with steps and audit rows.
  - The schema is at version 7, adding `turn_steps`.
- **Recording:**
  - `commitTurn` takes `steps`.
  - `runTurn` pushes a `model_call` per round and a `tool_call` per tool result.
  - `OpenTurn.steps` is filled by the Claude runner (one `model_call` per new stream message id, with text added from later lines of the same reply), by `/gate` (gated tools, with the decision text as the result) and by agentbus.
- **Endpoint:** `src/server/agent-route.ts` has `agentRoutes` and the `AgentDetails` type. `AppDeps.rulesDir` is optional, so the rule files can be listed; `startStack` passes it.
- **Page:**
  - `web/src/components/AgentDetails.tsx`: a side overlay (`role="dialog"`) with the sections Definition, Rules, Sessions, Pending and Loop. Turns are `<details>` elements, steps an ordered list, and the prompt and arguments are in `<pre>`.
  - Agent cards gained a "details" link button, and `App` holds which agent's details are open.
- **Tests:**
  - `test/agent-details.test.ts`: native steps survive a reopen; a crashed commit stores no steps; the endpoint's sections; 404.
  - `test/claude-runner.test.ts`: the steps of a fake Claude turn, in order.
  - `web/test/agent-details.test.tsx`: every section, Escape and close, the error. `app.test.tsx` opens details from a card.
  - `web/test/setup.ts` raises Testing Library's async timeout to 5 s. An app test once timed out at the 1 s default while the whole suite ran in parallel.
- **Real check** (`pnpm cli serve`, scratch DB): the human asked researcher (Claude) to count `.md` files. `GET /api/agents/researcher` showed its frontmatter, 11 facts, the three rule files, the session for `d1`, and the turn's steps: `model_call` 1, then `tool_call Bash` allowed by `bash_allowed/2`, then `model_call` 2 with the answer. The panel was not opened in a browser, because none is available here. Checklist item 6 in E5.
