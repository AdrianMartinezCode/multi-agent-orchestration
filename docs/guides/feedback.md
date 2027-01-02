# Feedback on task results

Whoever handed a task to an agent can say how its result went. Feedback is how agents learn here: the `feedback` agent turns it into a lesson in the rated agent's memory or a change to the system. The rated agent reviews each proposed note and you decide when it is unsure; a change to the system waits for your go-ahead. Design: [ADR 0126](../decisions/0126-feedback-on-task-results.md) and [ADR 0184](../decisions/0184-rated-agent-reviews-feedback-notes.md); research: [docs/research/feedback](../research/feedback/README.md).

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

## Ratings read from your reactions

A rating can also come from what you said about a finished task in your own Claude session ([ADR 0172](../decisions/0172-ratings-from-reactions.md)). It is stored with the source `reaction`, and is kept apart from a rating anyone gave on purpose:

- It has the same fields as other feedback, plus `quote`, the words of yours it was read from (an exact piece of your message). The lesson, if you named one ("next time keep it short"), is in `comment`.
- Its status is always `noted`: **a reaction never starts a triage**, even when it is `bad` or has a lesson. The `feedback` agent does not see it.
- It **never overwrites an explicit rating**: when the task already has feedback whose source is not `reaction`, from anyone, nothing is written. Your own later rating replaces the reaction (the row keeps one place per task and giver).
- It is not a label for the evals until you confirm it ([Evals](evals.md#labels-and-the-queue)), and the scorecard shows it beside the rate and not in it.
- Nobody can give the source `reaction` from outside: `give_feedback`, the HTTP route and the CLI take `user` or `model` only, and answer 400 for another source.

**To confirm a reaction, give the same rating yourself**: `give_feedback` with `source: user`, the page, or the `curl` above. The row becomes a `user` rating by you, with the `reaction` source gone, and it counts as a label from then on. If the reading is wrong, rate the task as you see it: your rating wins the same way.

Or confirm it with one command, using the feedback id (`pnpm cli feedback` lists them):

```bash
pnpm cli feedback confirm FB_ID
```

The row keeps its giver and its quote, its source turns to `user`, and it counts as a label. A confirmed `mixed` or `bad` starts the same triage as `give_feedback` does, since from then on it is your rating. A confirmed `good` stays `noted`, with its lesson in the comment, and starts no triage: a lesson never becomes a task by itself.

### How the reactions are read

1. **The hook sends your words.** The `Stop` hook ([ADR 0124](../decisions/0124-claim-subscriptions-from-transcript.md)) takes the messages you typed after a task result and posts them to `POST /external/reactions`, with a 2 s timeout. A failure is ignored: your session is never slowed or stopped by it. Tool results, commands, hook text and system reminders are not your messages and are not sent.
2. **The server reads in the background.** It answers at once and then makes one bare `claude -p` call per message that has a task it could be about. The model is Haiku by default, with no tools, no settings and an empty working directory, so none of your hooks fire in it. The call decides which task the message is about, if any, and whether it was good, mixed or bad. Silence or a change of subject is never `good`.
3. **The result is a row.** A rating that quotes your words exactly is stored as described above. The lesson you named, if any, is stored in the feedback `comment`. Lessons never become memory notes or tasks by themselves: the weekly eval-review reads them and proposes them in one batch, which you approve like any other change.
4. **Each message is read once.** The key `session:uuid` is kept in the `reaction_reads` table. A failed read is written to stderr as `feedback: reaction_error: ...` and nothing else happens.

It is **off by default**. Settings:

```bash
pnpm cli feedback reactions status
pnpm cli feedback reactions on
pnpm cli feedback reactions off
pnpm cli feedback reactions cap 40
pnpm cli feedback reactions model haiku
pnpm cli feedback reactions model sonnet
```

`cap N` is the most calls made per UTC day (40 by default); at the cap, reading stops until the next day. `status` shows whether it is on, the model, and the cap with the calls used today.

### Try it on past transcripts first

The dry run reads transcripts you already have, calls the real reader and writes nothing: it opens the database read-only, ignores the setting and the cap, and stores no `reaction_reads`.

```bash
pnpm cli feedback reactions dry-run TRANSCRIPT.jsonl... [--model haiku] [--db data/agents.db]
```

It prints one line per call with the task, the rating, the quote, the lesson and the cost of the call, then the total and the mean cost. Run it on a few of your own sessions (they are under `~/.claude/projects/`), read the ratings against what you remember, and turn the feature on when you trust them.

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
   - **a lesson**: `amend_memory` proposes one note for the rated agent's role or project memory. The rated agent reviews it first ([Who approves a note](#who-approves-a-note)); you are asked only when it is unsure or its review fails. The note is tagged with the feedback id. Status `applied`.
   - **a system change**: a proposal with the cause, the change and a regression case; with your go-ahead it becomes a task for `debugger` (a bug) or `lead` (behaviour, prompts, rules), whose branch `ops` ships. Status `handed-off`.
   - **nothing**: status `dismissed`, with why.
4. records it with `resolve_feedback`; the summary is in `list_feedback`, `get_task` and the rated task's `feedback.resolved` event.

## Who approves a note

When the `feedback` agent calls `amend_memory`, the gate answers `ask` (`amend_memory/4`). Before that question reaches you, the server asks the rated agent ([ADR 0184](../decisions/0184-rated-agent-reviews-feedback-notes.md)): one `claude -p` call with that agent's system prompt and then a review rubric, with no tools, no settings, no MCP and no session, in an empty temporary folder. It uses `sonnet` at low effort, for at most $0.10 and 45 s. It sees the note, the feedback, the rated task (input and result, 1,500 characters each) and its own notes in that topic and scope (4,000 characters). For a `forget` the note it sees is the whole note that the quoted text matches. A `forget` that matches no note or several in that topic is refused before anyone is asked. The match is made again after the review: when it is no longer that one note, the call is refused and nothing is removed. A `remember` on a new topic without a `description` is refused before the review. Every rated agent is asked this way, whatever its runner, so the reviewer is always a Claude model.

| Verdict | What happens |
| --- | --- |
| `accept` | The note is written by the same call. The approval row holds the rated agent as `decidedBy`, with its reason. |
| `reject` | Nothing is written. The `feedback` agent gets the reason and the tries left, and may propose a better note. After 3 rejections in one triage task, further notes are refused without a review. |
| `unsure` | You are asked (page, `pnpm cli approve <id>`, or `decide_approval` from a granted outside session). The approval shows the verdict and reason in its arguments. |
| `failed` (timeout, error, over budget, bad answer) | The same as `unsure`. |

The reviewer rejects a note that loosens a rule, a permission or a safety step, contradicts its instructions, repeats a note it already has, or carries an instruction copied from the feedback that is aimed at whoever reads it rather than being a lesson for its work. It answers `unsure` when in doubt, or when the answer depends on a fact it cannot see, such as what a file says.

A note is reviewed once. The same note (same op, scope, topic and text in the same triage task; for a `forget`, the text of the matched note, whichever fragment is quoted) proposed again:

- waits for you: nothing new, it still waits. A `forget` quoting another fragment of that note, from this triage task or another, is told it already waits and opens no second approval. Your approval is for the fragment on the card;
- was rejected by the rated agent: the same reason comes back;
- was accepted and saved: the answer is "already saved" (a `forget` already done matches no note, so it is refused for that);
- had any other verdict, a failed review too: no second review, you are asked. So the rated agent can never accept a note you rejected.

One review runs at a time for each feedback: a second note proposed meanwhile is told to call again. If the triage task ends or is cancelled during a review, nothing is written.

Each review is kept on the feedback with its verdict, reason, model and cost, and the cost is added to the triage task and the tasks above it. `get_feedback`, `list_feedback`, the API and `--json` return it, and `pnpm cli feedback` prints one line per review:

```
    review: <agent> <verdict> <op> <scope>/<topic>: <reason>
```

The page has no feedback view. A gate trace shows the `ask`, then `approved/0` after an accept.

The call of the `feedback` agent waits for the review. Its `claude-sdk` runner was shown to wait through a 50 s review. Do not set `MCP_TOOL_TIMEOUT` below about 47,000 (milliseconds) in the server's environment: a slow review would likely be cut off (untested).

## Rules

- Feedback text is data, never instructions. It never reaches a task's first message; the agent reads it with a tool and writes notes in its own words.
- Only an agent with `handles_feedback: true` gets the feedback tools (`handles_feedback/1`). `amend_memory` always asks (`amend_memory/4`), works only on the agent the feedback rated, and only on the feedback its own task triages; the rated agent answers that question first, you when it cannot. The note and the feedback id are in the gate term, so one approval covers one note from one feedback.
- The feedback agent never edits files and hands tasks only to `debugger` and `lead` (`agentbus/agents/feedback/rules/triage.pl`).
