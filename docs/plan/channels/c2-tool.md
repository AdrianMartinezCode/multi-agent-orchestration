# C2: the tool, the gate and who takes part

Needs C1. The rules are in [semantics.md](semantics.md). After this epic an agent could use a channel, but the tool is offered to nobody until C5: it is `optIn`, and a server option names the agents that have it, as the workflow graphs had it before their cutover.

## The tool `channel`

`src/features/channels/adapters/in/turn/`, one feature tool with an `action`.

| Action | Takes | Answers |
|---|---|---|
| `post` | `text`, `channel` | The post's id, and for each mention whom it reaches |
| `reply` | `to` (a message id), `text` | The same |
| `read` | `all`, `channel` | Everything pending in full, which then counts as given; with `all`, the whole channel, newest part first when it is long. Tainted ones included |
| `thread` | `id` | The post with its replies |

- A field that the action does not take is refused by name. Every problem is answered at once, with what to do.
- **Messages are named by their number in the channel**, which is what every text shows (`Message 5`). `to` and `id` take that number, and `post` and `reply` answer with it. The internal id never reaches an agent. An instance in two channels names the channel too; without it, the call is refused and lists both.
- A tainted message that a step only announced counts as given in the read state, so it is no longer pending. `read` must still return it: it also gives the tainted messages that the instance was told of and has not read. This needs its own mark in the read state, or a rule as simple; a test covers it: announced in a step, then `read` shows its text and taints the task.
- `read` or `thread` with nothing new since the last one in this turn says so, and that nobody waits on a channel.
- `offeredIn`: the turn's task has a channel (`find-channels`), and the agent takes part. `offered`: never a toolless agent.
- The description is short, since each offered tool costs tokens in each turn: what a channel is, and that help comes with the prompt block (C5).

## Taint

`read` and `thread` may show text of a tainted task. Then, in this order: mark the reader's task as tainted in a transaction of its own; then return the text. The gate has to see it for the next call of the same turn. The `claude-sdk` path reads the thread's state at each call; `native` reads it once for each turn, so it must read it again after such a call. A test for each of the two: read a tainted post, then a Bash call asks.

The first half of C2 returns tainted messages without their text, and `unread` gives each of them again for ever. When the taint is stored, both end: the text is given, and the read state keeps which tainted messages were announced but not read.

## The gate

`rules/features/channels.pl`: the action `channel(Op, Info)`, allowed by default, audited like other tools. `Info` names the channel's owner and whether tainted text is asked for. Library rules `no_channel` (neither reads nor posts) and `no_channel_posts` (reads only) in `rules/lib/` and the catalogue, so that a team or a plugin can restrict it. Rules, golden files, inventory and the catalogue's guide are updated for exactly these.

## `channel:` in `agent.md` and `team.md`

A boolean, true when left out, read by `find-channels`. Set `channel: false` in the agents that rule 5 names. A plugin's agents and teams may use it as well, so `plugin_format` and `validate_plugin` know it.

## Subagents

- The `PreToolUse` hook refuses `mcp__agentbus__channel` from a subagent, in the same words as for a tool that does not exist, and leaves no step that names a channel in the text the subagent sees.
- `subagentsOf` in `sdk-options.ts` adds `disallowedTools` with this tool for every named subagent. For an agent with `subagents: true`, the built-in types must not list it either: find out how the SDK does this (for example a definition that replaces the built-in one), and if it cannot be done, say so in the result. The refusal by the hook holds in any case.

## Tests

Each action with good and bad input; offered or not in a turn with a task, without one, for an agent with `channel: false`, without the option; the two taint tests; a subagent's call refused, through the SDK's hook and through `POST /gate`; the gate's rules with both library rules; a plugin agent in a channel.

## Slices

1. `channel:` in both files, with the agents that get it, plugins included.
2. The tool with the gate rules and the option.
3. Taint inside a turn.
4. Subagents.
