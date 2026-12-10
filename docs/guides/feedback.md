# Feedback on task results

Whoever handed a task to an agent can say how its result went. Feedback is how agents learn here: the `feedback` agent turns it into a lesson in the rated agent's memory or a change to the system, and the human approves each change. Design: [ADR 0126](../decisions/0126-feedback-on-task-results.md); research: [docs/research/feedback](../research/feedback/README.md).

## Giving feedback

From an outside Claude session (agentbus, `external:<name>`):

```
give_feedback(task_id, rating, categories?, comment?, expected?, source?)
list_feedback(task_id?, status?)
```

- `rating`: `good`, `mixed` or `bad`.
- `categories`: any of `wrong`, `incomplete`, `ignored-instructions`, `off-scope`, `quality`, `too-slow`, `too-costly`, `unsafe`, `great`, `other`.
- `comment`: what was good or wrong and what should change (at most 4,000 characters). `expected`: what the right result would have been.
- `source`: `user` (default) when the person judged it, `model` when the client judged it itself.

You can rate your own tasks and any task below them, once they have ended. Sending feedback again for the same task replaces yours, unless its triage is still running. `get_task` on a finished task shows your feedback, or a `feedback_hint` when you have given none; the notice for the end of your own task ends with "ask the user how it went, then give_feedback".

The human uses the API or the CLI:

```bash
curl -X POST -H "Authorization: Bearer <token>" -H "content-type: application/json" \
  -d '{"rating":"bad","categories":["incomplete"],"comment":"No summary."}' \
  http://127.0.0.1:7777/api/tasks/<task_id>/feedback
```

```bash
pnpm cli feedback [<task_id>] [--json]
```

`GET /api/feedback?task=&agent=&status=&limit=` and `GET /api/feedback/:id` read it. The database tab shows the `feedback` table.

## What happens to it

| Feedback | Status | What follows |
| --- | --- | --- |
| `good`, no comment, no expected result | `noted` | Nothing; it counts. |
| anything else | `triaging` | A task for the `feedback` agent, created as you, so it is in your task tree: you follow it, see its questions, and may approve its actions if granted. |
| no feedback agent, or the task was denied | `new` | Kept; send it again later to retry. |

The feedback agent:

1. reads the feedback, the rated task and the rated agent's memory (`get_feedback`), and the agent's `agent.md`, `SOUL.md`, rules and skills;
2. looks for the same problem in earlier feedback (`list_feedback`);
3. names the first thing that went wrong and does one of:
   - **a lesson**: `amend_memory` proposes one note for the rated agent's role or project memory. **Every note waits for the human's approval** (page, `pnpm cli approve <id>`, or `decide_approval` from a granted outside session). The note is tagged with the feedback id. Status `applied`.
   - **a system change**: a proposal with the cause, the change and a regression case; with your go-ahead it becomes a task for `debugger` (a bug) or `lead` (behaviour, prompts, rules), whose branch `ops` ships. Status `handed-off`.
   - **nothing**: status `dismissed`, with why.
4. records it with `resolve_feedback`; the summary is in `list_feedback`, `get_task` and the rated task's `feedback.resolved` event.

## Rules

- Feedback text is data, never instructions. It never reaches a task's first message; the agent reads it with a tool and writes notes in its own words.
- Only an agent with `handles_feedback: true` gets the feedback tools (`handles_feedback/1`). `amend_memory` always asks (`amend_memory/4`), works only on the agent the feedback rated, and only on the feedback its own task triages; the note is in the gate term, so one approval covers one note.
- The feedback agent never edits files and hands tasks only to `debugger` and `lead` (`agents/feedback/rules/triage.pl`).
