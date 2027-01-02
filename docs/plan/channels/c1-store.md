# C1: domain and store

The rules are in [semantics.md](semantics.md). This epic builds everything that needs no agent, tool, prompt or page. Nothing on `main` changes its behaviour.

## Where

A new feature module `src/features/channels/`, by the [standards](../../standards/README.md), with `src/features/workflows/` as the pattern to copy. It is listed in `src/main/feature-list.ts`.

## Domain (pure, no I/O)

- `channel.ts`: a channel has an id and an owner, which is a task or a workflow run.
- `channel-message.ts`: id, channel, sequence number, the post it answers if it is a reply, the author's task and agent, text, `tainted`, time. `create` checks the limits. The headline is the first line of the text.
- `mention.ts`: reads the mentions of a text (`@lead`, `@all`, `@<agent id>`, `@<task id>`), leaving out code spans and fenced blocks, email addresses and the author. Agent ids may hold a dot (`audio.mixer`), but a full stop that ends a sentence is not part of one. `matches(mention, instance)`.
- `pending.ts`: from an instance, its read state and the messages it has not been given, says what the next step adds: nothing, the pending line, or messages in full, and the new numbers. All of the table "When an instance reads" is here, with its limits as named constants: old messages, a delivery in parts, the 20 tool calls, replies to own posts, tainted posts.
- `channel-text.ts`: the texts an agent reads: the pending line, messages in full, a thread. Each message is a quoted block with author, task and time, as `data-block.ts` of the workflows does it. Move that helper to a shared place instead of copying it.

## Store

Tables `channels`, `channel_messages`, `channel_reads`, in one migration with the next free number on `main`. Numbers are given for each channel. The contract says: when a message is visible, every lower number of its channel is too; an adapter with several writers takes the number under a lock on the channel's row. Nothing is ever deleted; triggers refuse it, as for workflow runs.

One port, `ports/out/channel.repository.ts`, with as few methods as the use cases need. Another session will write Postgres and DynamoDB adapters for it, so:

- each method is one whole step, such as "store this post with its mentions, opening the channel if it is the first", and none lends out a transaction;
- no method needs a join with tasks or runs;
- contract tests in `test/support/` run against the port, not the SQLite class.

## Use cases

| Use case | Does |
|---|---|
| `find-channels` | The channels an instance is in and which one it posts to, by rules 1 and 3 to 6, from ports of the core for tasks and teams. Writes nothing. Runs (rule 2) come with C4; `channel: false` is a function it is given, and its frontmatter comes with C2 |
| `post-message` | Stores a post or a reply at once; opens the channel with the first post; refuses by limits, an ended owner or an unknown post; stores the same text only once by the rule for turns that run again; answers for each mention whom it reaches |
| `take-step` | What the next step adds for an instance, by the table, and stores its new read state in the same step |
| `read-channel` | What `read` and `thread` return. Says which of the messages are tainted; storing the taint comes with C2 |
| `list-messages` | The messages of a channel for people, in pages, with who has read up to where and which posts are from tasks that failed or were cancelled |

An event is published after a post is stored, for the page and for C3.

## Tests

- Every line of the table "When an instance reads", and both limits at their edge.
- Mentions: each kind, in code, in an email address, at the end of a sentence, unknown, of oneself, of an agent that starts later.
- A property test: for any order of posts, replies, mentions, steps, new tasks and changes of context, no message is given twice in full in one context, every pending mention is given in full if its instance takes enough steps, and no tainted text is ever in a step.
- The context changes: what was given before shows as headlines.
- Two tasks of one lead agent have two channels; a lead below another lead is in both, and posts to its own.
- The migration on a copy of the schema before it, and run twice.

## Not in this epic

The tool, the gate, prompts, runners, the workflow parameter, the page.

## Slices

A builder's turn is stopped after 15 minutes, so the work is cut small. Each slice is on top of the one before.

1. Domain: `channel.ts`, `channel-message.ts`, `mention.ts`, with their tests.
2. Domain: `pending.ts` and `channel-text.ts`, with the property test, and the move of the `data-block.ts` helper. This is the hardest part.
3. Port, in-memory fake, migration, SQLite adapter and the contract tests.
4. The five use cases, the module with its wiring in `src/main/`, and the event.

Then one review of the whole branch against `semantics.md`, and its findings fixed.

Builders run the test files of what they changed, by name, with `test/layers.test.ts`, the typecheck and the lint, and never the full suite. A new migration and feature also change `test/features/store-golden.test.ts`, `test/features/registry.test.ts` and maybe other recorded files: they are recorded again only for the intended change, and the report says which.
