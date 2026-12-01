# 0040. Subconversations, instances, and static and instantiated agents

- Status: accepted (vocabulary and direction; mechanics are decided by the iteration that builds them)
- Date: 2026-12-01

## Context

Before iteration 6, the human set out what the React page should show and raised questions about how agents run. Two of these need shared words before anything is built:

- The page should show, inside a conversation with one agent, the calls between other agents as a graph the human can review and write into.
- Some agents should run as a single long-lived instance (for example a monitor), others as many independent instances (for example a researcher), and it matters which instance receives a message.

Today one dispatcher runs one turn at a time (ADR 0036). Native agents rebuild their context per turn; Claude agents keep one session per agent and thread (ADR 0025) in one worktree per agent (ADR 0024). Messages do not record which delivery's turn sent them.

## Decision

- **Thread (conversation):** all messages with one `thread` id, rooted at the human or an outside event.
- **Subconversation:** the messages in a thread between exactly two agents, in both directions, any number of them. The human is not part of one. A thread's subconversations form a directed graph rooted at the human, with an edge from the agent that opened a subconversation to the agent it asked.
- **Instance:** one running context of an agent (today: a native turn's rebuilt context, or a Claude session for one thread).
- **Agent kinds, as the direction:** *static* agents have at most one instance at a time and are long-lived, woken by events (schedules, webhooks) rather than run as a never-ending process; *instantiated* agents can have many instances at once. How the kind is declared (likely frontmatter), how an instance is chosen for a message, and how parallel turns work are not decided here.
- The open questions (instance choice, effort for Claude agents, Claude subagents) and their current answers are kept in [architecture.md § Conversations and instances](../architecture.md#conversations-and-instances), not decided here.

## Consequences

- Iteration 6 can name the subconversation graph and build it. Building it exactly needs a `cause` link on messages (planned in the [iteration 6 notes](../plan/iteration-6/README.md)).
- Static and instantiated agents imply parallel turns, which bring back lease renewal (ADR 0036) and per-instance worktrees or sessions for Claude agents. Each of those gets its own ADR when built.
