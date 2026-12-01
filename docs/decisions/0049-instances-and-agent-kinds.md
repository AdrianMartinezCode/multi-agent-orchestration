# 0049. An instance is (agent, thread); static and instantiated agents

- Status: accepted
- Date: 2026-12-01

## Context

[ADR 0040](0040-subconversations-and-agent-kinds.md) named static and instantiated agents and asked which instance receives a message. It left the mechanics to the iteration that builds them ([iteration 7](../plan/iteration-7/README.md), decision 4). Until now one dispatcher ran one turn at a time, so every agent had exactly one instance and the question did not arise.

## Decision

- **`kind:` in `agent.md`**, either `static` (the default, how every agent behaved before) or `instantiated`. Anything else is a load error. The gate gets the fact `kind(Agent, K)` for every agent.
- **An instance is one agent working in one thread.** Messages are still addressed to the agent, and the thread picks the instance. A reply in a thread reaches the instance already working there; a message in a new thread starts a new one. Instances are not stored anywhere: they exist as claims in the queue.
- **One turn per instance at a time, enforced by the claim.** `claimNext` skips a queued message when:
  - it is for a **static** agent that has any claimed message, in any thread;
  - it is for an **instantiated** agent that has a claimed message in the same thread.

  Everything else is claimed oldest first, as before. Messages for one instance stay in order: the next one is claimed only after the current turn ends.
- **The store does not read agent folders.** The dispatcher passes the list of instantiated agents on every claim, read from `agent.md` like everything else, so a change applies to the next claim. An agent whose `agent.md` does not load counts as static.
- **The demo agents:**
  - `researcher` is instantiated: questions in different threads are independent.
  - A new static `monitor` (native) is woken by a schedule (`heartbeat` in `config/events.example.json`). Its messages queue behind its running turn.

## Consequences

- With one turn at a time (`--parallel 1`) nothing changes, because no message is ever claimed while another is.
- The rule also applies to callers that claim without going through the dispatcher. A test that claimed two messages for one agent without finishing the first now has to complete it in between.
- Sending to one particular instance from another thread (`agent#instance`) is not possible. It is deferred until something needs it.
- Until E4, the turns of an instantiated Claude agent in different threads share that agent's single worktree (ADR 0024). `researcher` only reads files, and E4 gives each thread its own worktree.
