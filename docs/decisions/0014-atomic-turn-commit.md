# 0014. Loop: atomic turn commit, idempotent replay, safety caps

- Status: accepted; the `maxTurns` cap is superseded by [0035](0035-thread-limits-turn-check.md)
- Date: 2026-12-01

## Context

The architecture asks for at-least-once delivery with "replay the whole turn, made idempotent" instead of step-level resume. A turn has several effects: messages to other agents, gate decisions, the turn's own output, the claimed message becoming `done`, and memory notes written to a file. A crash at any point must not lose a message or send one twice. Separately, nothing in iteration 1 stops two agents from replying to each other forever (hop and turn limits are iteration 5).

## Decision

- **Buffer, then commit once.** During a turn the loop only collects effects in memory: outgoing envelopes, audit rows, final text and tool calls. At the end, one `store.transaction` writes audit rows, enqueues outgoing messages, saves the turn record and marks the trigger `done`. A crash before the commit leaves the trigger claimed (recovered on restart) or released (on a caught error) with no other trace; a crash after it leaves nothing to redo.
- **Memory is the one effect outside the transaction.** `remember` appends to `memory/MEMORY.md` during the turn, tagged with the trigger message id; a replayed turn finds the tag and skips the write (ADR 0011).
- **Failures go back to the queue.** Any error in a turn (bad `agent.md`, model error after its retry, tool failure, commit failure) calls `store.release(id, error)`. `claimNext` marks the message `failed` once it used every attempt (ADR 0010). A message to an unknown agent is failed immediately.
- **Tool results go back to the model** as tool messages: `sent to writer`, `saved to memory`, `denied by can_message`, or `error: ...` for malformed calls. Malformed calls are not gate actions and are not audited.
- **Caps (safety stops, not rules):**
  - `MAX_TOOL_ROUNDS = 5` model rounds with tool calls per turn; a sixth round's calls are not run and the turn records `[stopped: ...]`.
  - `runUntilIdle({ maxTurns })`, default 50, returns `{ turns, stopped: "idle" | "max_turns" }`. Used by `run --once` so a ping-pong ends.
- **Context** is rebuilt every model call: system prompt plus a runtime section (agent id, reachable agents, how to reply) plus memory, then up to 20 earlier messages in the thread involving the agent, then the trigger. Other agents' messages are `user` turns prefixed `[from x]`; the agent's own sends are `assistant` turns prefixed `[to y]`.
- **One runner for all native agents.** `NativeRunner` claims from the shared queue and runs one turn at a time. The per-agent `AgentRunner` interface (`start`, `deliver`, `stop`, `status`) is introduced when `ClaudeCodeRunner` needs it (iteration 3).

## Consequences

- At-least-once delivery with effectively-once effects inside SQLite; only memory notes rely on the tag check.
- A model call that succeeded before a crash is paid for again on replay; acceptable on free tiers.
- The caps are crude. Iteration 5 replaces `maxTurns` with real hop and per-thread turn limits enforced by the gate.
