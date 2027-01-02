# C3: delivery at each step

Needs C2. The table "When an instance reads" in [semantics.md](semantics.md) is built in C1 as `take-step`. This epic calls it where an agent can hear it. It works only for turns that are offered the tool, so nothing changes for anybody before C5.

## The seam

A port of the core, for example `StepTextReader` with `stepText({ agent, thread, context, at })`, where `at` is `turn-start` or `after-tool`. The feature implements it; the runners know nothing of channels. It returns text or nothing, and it never throws into a turn: an error is logged and adds nothing.

`context` is the read state's context: the Claude session id, or, where there is none, the trigger message with its attempt. At the start of a new session the id is not known yet: the state is stored under the trigger and its attempt, and taken over by the session's id as soon as the first `PostToolUse` of the same turn names it.

**Reading and steps share one context.** The tool's `read` and `thread` store under the trigger message since C2. They must use the same context as the steps of their turn, or each makes the other look like a new session and headlines come twice. Test: step, `read`, step, in one turn and over a resumed session.

## Where

| Runner | Turn start | After a tool call |
|---|---|---|
| `claude-sdk` | The turn's `now` block | A `PostToolUse` hook that returns `additionalContext`. Nothing when the input has `agent_id`. It fails open, unlike the gate's hook, and has a short time limit |
| `native` | The same | Added to the last tool result of a round |
| `claude-cli`, `antigravity-cli`, `code` | The same | Not in this version; the guide says so |

- Tool calls that fail count as a step too, if the SDK's `PostToolUseFailure` can add text in the same way.
- Several tools called side by side give several hooks at once: one step must not be given twice. The state is read and written in one synchronous transaction.
- The wrap-up run of a budget that is used up gets nothing: it has to finish.
- A step that adds nothing must cost next to nothing. Long turns make hundreds of tool calls, and the database has a gigabyte. `find-channels` walks the task tree and loads all teams once for each team today, and `take-step` reads every message: fix both. No scan: one indexed read on a channel's highest number, and nothing at all when the task has no channel.
- What was added is stored in the turn's steps as its own kind, so that the page and later measurements can show what an agent was told, and when.

## Tests

- With a fake `query()` that calls the hooks as the SDK does: a mention that comes during a turn is in the answer of the next hook, once; a subagent's call gets nothing; calls side by side get it once; a resumed session is not given it again; a new session gets headlines; an error in the store leaves the turn whole.
- `native`: the same through a scripted model.
- Two tasks of one channel running side by side in one dispatcher: one posts with a mention, the other has it in its next step.
- A check with the real SDK, without cost for a model where possible, that `additionalContext` of `PostToolUse` reaches the model. The orchestrator makes the real run if it needs a model.

## Slices

1. The seam, the turn's start and the read state's context.
2. The `claude-sdk` hook.
3. `native`.
4. The step's own kind in the record, in the contract and in the details of a turn on the page, as plain text.
