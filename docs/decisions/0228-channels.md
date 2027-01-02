# 0228. Channels: a shared place for the tasks of one piece of work

- Status: accepted
- Date: 2027-01-02

## Context

Agents reach each other only by direct messages and tasks. When a builder learns something that the architect or another builder needs, it goes through the lead, which costs turns, and the other builders never hear of it. The human asked for a common channel for a team, and for a workflow run as a parameter of the workflow, with mentions, threads, and no agent that misses it for ever.

## Decision

A **channel** belongs to one piece of work: a team lead's task and all tasks below it, or a workflow run that asks for its own. The [rules](../plan/channels/semantics.md) are exact. The main choices:

1. **One channel for each piece of work, not one for each team.** Otherwise two features of one team mix, and `@builder` reaches builders of the other.
2. **A post is visible at once.** Messages and task changes are held until the turn commits, but a turn can take many minutes, so a held post would come too late.
3. **Reading happens at each step of a running turn,** not only at the start of a turn. Most agents do their whole task in one long turn, so a mention that waits for the next turn would often never be read.
4. **A mention makes its target read all its pending messages.** Without one, an agent sees one line with the count and the headlines, and gets everything once too much has gathered.
5. **Replies are not pending.** The author of a post sees only how many it got.
6. **A mention starts no turn and opens no ended task.** Urgent things stay with `send_message`. The author is told at once whom a mention reaches.
7. **Subagents are kept out** at the tool list, at the gate's hook and at the text added to a step.
8. **Agents whose value is a fresh view take no part**: reviewers, verifiers and judges. It is one line in `agent.md`.
9. **The read state belongs to the context**, the Claude session, and is stored when text is added. So nothing is pushed twice into one context, and the end of a turn writes nothing.
10. **Text of a tainted task is never pushed.** Reading it is the agent's own act, and taints its task first.

Rejected: a channel as a thread of the message queue (each message there starts a turn of one receiver); posting through the lead (today's cost); a channel for each team for ever.

## Consequences

- An agent's context grows by what others post. Limits for each step and each task bound it, and C7 measures turns and cost beside runs without a channel.
- Text of one agent enters another's turn. It is framed as data. Inside one piece of work, a channel reaches further than `can_message`, on purpose.
- A channel joins instances that are alive at the same time. `@architect` reaches nobody once the architect's task has ended; waking ended tasks is a decision of its own.
- Storage is behind one port, for the other stacks of [ADR 0225](0225-one-core-two-stacks.md).
