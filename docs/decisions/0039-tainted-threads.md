# 0039. Tainted threads ask before Bash, edits and hand-offs to Claude

- Status: accepted; amended by [0189](0189-schedules-do-not-taint.md): a schedule does not taint its thread
- Date: 2026-12-01

## Context

Outside events (ADR 0038) bring text nobody on our side wrote into a thread. The architecture's injection guard asks for approval before risky actions in such a thread: Claude Code routing, Bash, and edits. Approvals (ADR 0037) give a rule a way to pause an action. Framing the event as untrusted data is only advice to the model. In the manual check below, Claude declined to act on an event alone, but a later message in the same thread, which may itself be shaped by the event, is acted on.

## Decision

- **A thread is tainted** when it holds any message from `source:*` (`store.threadTainted`). `ThreadContext.tainted` carries this, and the gate asserts the fact `tainted`. It stays tainted, and nothing un-taints it.
- **`decide/4` runs three steps:**
  1. The first `decide_rule/4` answer, as before.
  2. **Taint** (`tainted_thread/1`): when `tainted` holds, the actor is not the human, and the action is risky, an `allow` from step 1 becomes `ask`.
  3. **Grant** (ADR 0037): an `ask` with `granted` becomes `allow` by `approved/0`.
- **Risky actions:**
  - a Claude Bash command (`tool(_, bash(_, _))`);
  - a Claude edit (`tool(_, edit(_, _))`);
  - a send to an agent with `route(To, claude_code)`.
- The plan placed `tainted_thread/1` as a clause before the rules it guards. A step after `decide_rule/4` is used instead, so "would be allowed" is the real answer of the later rules rather than a copy of their conditions.
- **What does not change:** denials stay denials. Read-only tools, `remember`, web tools, sends to native agents and the agentbus pass-through are not affected. Native agents have no Bash or edit tools, so for them only a hand-off to a Claude agent asks.

## Consequences

- In a thread started by a webhook or a schedule, the human approves each command, edit or hand-off to Claude. With one-shot grants, the same command later asks again. This is noisy on purpose; per-agent taint policies are out of scope.
- Taint does not spread to new threads, because agents only send within their thread.
- Contract cases in `test/gate.cases.ts` cover the three asks, the denials that stay denials and the unaffected tools. `CASE_AGENTS` gives the gate a Claude agent to send to.
