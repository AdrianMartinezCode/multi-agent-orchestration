# 0197. A task reply names the question it answers

**Status:** accepted · 2026-12-26

## Context

A hidden page closes its streams ([ADR 0196](0196-hidden-pages-close-their-streams.md)), so it can miss a task being answered elsewhere and asking again. The card then showed the first question while the typed answer went to the second.

## Decision

- `POST /api/tasks/:id/reply` takes an optional `asked`: the `seq` of the `task.state` event that put the question. When the task's latest state event is another one, or it no longer waits, the server answers 409 and applies nothing. The check runs again just before the reply is applied.
- The page always sends it. A task's card reads the question again when the task changes, and nothing can be sent until that reading is in.
- A call without `asked` works as before. The agent tools (`reply_task`) do not take it.

The event's `seq` is used rather than the question's text, which can repeat.

## Consequences

An answer typed for a question that has gone stays in the box, under the error, and the human decides whether it fits the new one.
