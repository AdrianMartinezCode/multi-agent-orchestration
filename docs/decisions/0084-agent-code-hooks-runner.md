# 0084. `agent.ts` hooks and an agent's own runner (`runner: code`)

- Status: accepted
- Date: 2026-12-08

## Context

Phase 4 of [docs/research/agent-packages](../research/agent-packages/README.md), the last one that needs code. After [0082](0082-agent-code-tools.md) an agent folder can bring tools, but what goes into a turn and how a turn runs are still fixed: the context is the same for every native agent (`src/context.ts`), Claude agents get the same prompt, nothing runs after a turn, and a turn is either our model loop or Claude Code ([0081](0081-runner-registry.md)). The user's aim is for an agent folder to hold "code to spawn the agent": a script, another CLI, another SDK.

## Decision

`defineAgent({ ... })` grows three optional members next to `tools`, validated like them (each must be a function):

- **`context(turn)`** returns text for this turn: what a file, a service or the time says now. `turn` is `{ agent, thread, messageId, dir, from, body }`. Native agents get it as a `## Context` section at the end of the system message; Claude agents (both runners) get it before the message in the prompt, not in the system prompt, so a resumed session does not see "instructions changed" every turn ([0029](0029-resumed-session-prompt-updates.md)). An empty string adds nothing. A throw fails the turn (released for retry).
- **`afterTurn(result, turn)`** runs after every turn of the agent, whatever its runner, with `{ status, output?, error? }`. It observes only: it cannot change the result, and a throw is printed and ignored. For notifying, logging or writing a summary somewhere.
- **`run(turn)`** runs the whole turn for an agent with **`runner: code`**, a new runner kind (route `code`, gate fact `route(Id, code)`, no model required, no runner-specific fields). `turn` has the message, the spec, the thread history (same limit as native turns), an abort `signal`, and **`turn.tool(name, args)`**, which runs a built-in or code tool through the same gate and checks as a native turn (`runTool`) and returns its text. `run` returns the turn's final text. Sends, questions and task changes are held and committed with the turn in one transaction ([0014](0014-atomic-turn-commit.md)); tool calls are stored as steps and shown live. A throw releases the message for retry, like a native turn; cancel aborts `signal`. `run` may spawn any process; what that process does outside `turn.tool` is not gated, so it is trusted like `agent.ts` itself.
- **A broken `agent.ts` now fails a Claude agent's turn too**, since its runners read `context`; this replaces 0082's "Claude agents keep the built-in tools". agentbus keeps that fallback for a file that breaks during a turn.
- A `beforeTurn` hook (skip or rewrite a message) is not built: no agent needs it yet.

## Consequences

- An agent folder can now hold everything the proposal listed except per-agent events: prompt, memory, subagents, skills, tools, rules, context, an after-turn hook and its own runner.
- `runner: code` agents are as visible as others (turns, steps, audit rows, the page) and as gated for what they do through `turn.tool`; anything else they do is their own code's responsibility.
- Metrics (tokens, cost, time) are not reported for `runner: code` turns.
