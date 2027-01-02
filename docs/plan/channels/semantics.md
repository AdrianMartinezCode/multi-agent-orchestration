# Channels: exact rules

Settled on 2027-01-02 after an independent review against `main` at 18f7f72c; [what the review changed](#what-the-review-changed) is at the end.

An **instance** is an agent working on one task. A **channel** is a shared place where the instances of one piece of work post messages that all of them can read.

## Which channels an instance is in

1. A task whose agent leads a team opens a channel, which belongs to that task, its **owner**. Every task below it takes part. Two pieces of work of one team never share a channel.
2. A workflow shape has an optional `channel`: `own` gives each run its own channel, for the run's owner task and the tasks of its steps; `none` gives its steps no channel. `start` may override it, and a run keeps the value it was started with. Left out, a nested run takes the channel of the run it is in, and any other run that of its owner's task.
3. An instance is in the nearest channel above it **and** in every channel it owns. So a lead below another lead is in both, and the owner of a run with its own channel is in that one too.
4. An owner goes on reading the channel of a run that has ended, until its own task ends.
5. `channel: false` in `team.md` opens none for that team. In `agent.md` it keeps the agent out: it neither reads nor posts. Agents whose value is a fresh view have it: `reviewer`, `verifier`, `advocate`, `bug-crawler`, `model-evaluator`, `eval-auditor`, `eval-judge`, `eval-labeller`.
6. No task, no channel: plain conversations stay as they are.
7. Nothing is stored before the first post. When the owner's task or run ends, the channel takes no more posts. Nothing is deleted.

An instance in several channels posts to the one it owns by its task, otherwise to the one above it, unless it names another.

## Messages

- A **post** has at most 1,500 characters. Its first line, at most 120, is the headline. Longer content is given as a path, a branch or a commit.
- A **reply** belongs to a post. There is one level: a reply to a reply goes to the same post.
- A message is stored and visible at once, not at the end of the turn, because a turn can take many minutes.
- If a turn runs again, a message with the same text, for the same trigger message and the same post, is not stored twice.
- At most 10 posts and 20 replies for each task, and 200 posts for each channel.
- When a message is visible, every message with a lower number in its channel is visible too.

## Mentions

| Mention | Who |
|---|---|
| `@lead` | The instance that owns the channel |
| `@<agent>` | Every instance of that agent in the channel |
| `@<task id>` | That instance |
| `@all` | Every instance in the channel |

- The author is never a target. Mentions inside code are text.
- `@lead` and `@all` always have the meaning above. An agent whose id is `lead` and that only takes part in the channel is reached by its task id.
- The answer to a message says for each mention whom it reaches: `running`, `idle` (reads it at its next turn), `ended`, `not started`, or that the agent takes no part in channels. For `ended` and for one that takes no part it says what can be done instead: the result of that task is with the lead; ask with `update_task` (`input-required`), or with `create_task` where the agent may.
- An agent that exists, and a task created in this turn, are valid. Any other `@word` is plain text, and the answer warns of it.
- A mention never interrupts a tool call, never starts a turn and never opens an ended task again. Urgent things stay with `send_message`, which does not change.

## Pending messages

- For an instance, pending are the posts after its read number, without its own, and the replies that mention it.
- **Other replies are never pending.** The author of a post sees only how many new replies it got.
- Posts older than the instance's task are **old**: they are shown once as headlines, and start nothing. Two mentions are the exception and are pending in full: one of an agent that had no instance before, for the first one that starts, and one of the reader's own task id (a task mentioned in the turn that created it is younger than the post). An old `@all` or `@lead` stays old.
- Mentions are kept as written and matched when an instance reads.

## When an instance reads

A **step** is a point where the server can add text for the agent: the start of a turn, and after each tool call of a running turn. The first row that fits counts.

| State | What is added at the next step |
|---|---|
| A delivery in full has not ended | Its next part |
| A pending message mentions the instance | All pending messages in full |
| 8 pending messages | The same |
| Pending or old messages not yet shown, at the start of a turn | The pending line: how many, and each headline with its author |
| The same, inside a turn | The pending line, at most once in 20 tool calls |
| Only new replies to its own posts | One line with the count, once |
| Otherwise | Nothing |

- One step adds at most 8,000 characters. A delivery goes on until the last message that was pending when it began.
- A mention that comes after the last tool call of a task's last turn is not read. The channel's view shows it as unread.
- **Read state.** For each instance and channel: the last message it was given, and the **context** it was given in (the Claude session; for an agent without one, the trigger message and its attempt). It is stored when the text is added. In another context, what was given before is old: the agent sees its headlines again and can read it, and nothing is pushed twice into one context.
- Nothing of a channel is written at the end of a turn.

## Waiting

Nobody waits on a channel: an instance that ends its turn to wait has ended its task, and one that reads again and again spends its budget. It posts and goes on, or asks its caller with `input-required`. A second `read` or `thread` with nothing new answers so, and repeats this.

## Security

- Each message is framed by the server with author, task and time, outside a fence that nothing in the text can close. Headlines are inside it too. The frame says that it comes from an agent, never from the human, and that an approval counts only as an answer to the agent's own question or from the gate.
- A post from a tainted thread is **never pushed**, neither text nor headline. The line says only that there is one, by whom, and that reading it taints the task. `read` and `thread` open it, and store the taint before they return the text.
- Posting and reading are actions of the gate, with their own audit rows, and the rules of an agent or a team can restrict them.
- Being in a channel widens whom an agent can reach, beyond `can_message`. That is intended, and holds only inside one piece of work.

## The tool

One tool, `channel`, with an `action`: `post`, `reply`, `read` (everything pending, and with `all` everything) and `thread` (a post with its replies). `channel` names another channel than the usual one. It is offered only in a turn whose task has a channel.

## Subagents

A subagent never reads, never posts and does not know that channels exist:

- the tool is not in its list, also when it inherits the tools of its agent;
- a call from one is answered as an unknown tool;
- nothing is added to a step of a subagent;
- the texts given to an agent tell it not to pass the channel on.

## How it fits the code

- **Inside a turn, `claude-sdk`:** a `PostToolUse` hook answers with `additionalContext`. Its input has `agent_id` only for a subagent's call. Unlike the gate's hook it fails open: an error there adds nothing and is logged.
- **Inside a turn, `native`:** the text is added to the last tool result of a round. `native` reads the thread's taint once for each turn, which has to change.
- **Other runners:** only at the start of a turn. Every agent in `agents/` uses `claude-sdk`.
- **At the start of a turn, all runners:** the `now` part of `TurnBlocks`, which reaches resumed sessions too.
- **Subagents:** `/mcp` cannot tell who calls; the `PreToolUse` hook can, and refuses. Named subagents lose the tool by `disallowedTools` in their definition. For an agent with `subagents: true` the built-in types need the same.
- **Taint:** read from the thread context, not only from `Task.tainted`: a thread with an outside event is tainted without it.
- **Runs:** `TaskPlaceReader.placesOf` names the run of a task. A nested run needs its parent's id as well.
- A feature module `src/features/channels/` holds all of it; the core gets only the seams it lacks.

## What the review changed

The review found four rules that would have failed: a hook at the end of a turn that could replace a task's result with "Noted"; tainted headlines shown to everyone; an owner that lost its run's channel when the run ended; and the advice to send a direct message where `can_message` forbids it. It also took the judges out, made old posts quiet for instances that start late, tied the read state to the context, and lowered the limits.

One limit stays open for the human. A channel joins instances that are alive at the same time. In `dev-change` the architect has ended before the builder starts, so `@architect` reaches nobody then. Waking an ended task for a question would be a new ability, with its own cost.
