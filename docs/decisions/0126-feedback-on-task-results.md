# 0126. Feedback on task results, triaged by a feedback agent

- Status: accepted
- Date: 2026-12-10

## Context

Callers of this system (outside Claude sessions as `external:<name>`, the human on the page) see a task's result but have no way to say how it went. Lessons stay in their heads; the same mistake repeats; nobody can count which agent fails how. Feedback could teach agents (their scoped memory, [0125](0125-scoped-agent-memory.md)) or point at a change the system needs (a prompt, a rule, a bug). It is also outside text that would steer later turns of an agent: a known path for memory poisoning. Research: [docs/research/feedback](../research/feedback/README.md).

## Decision

**Store.** Table `feedback` (schema v17): `id` (`fb_` + 8 hex), `task_id`, `agent` (whose result), `given_by`, `source` (`user` judged it, or the client's `model`), `rating` (`good | mixed | bad`), `categories` from a fixed list (`wrong`, `incomplete`, `ignored-instructions`, `off-scope`, `quality`, `too-slow`, `too-costly`, `unsafe`, `great`, `other`), `comment`, `expected`, `status` (`noted | new | triaging | applied | handed-off | dismissed`), `triage_task_id`, `resolution`, `actions` (each memory note or task it led to, with who and when). One row per task and giver: sending again replaces the earlier feedback and clears its outcome; it is refused while that feedback's triage task is still open. Comment and expected result are at most 4,000 characters. The rated task gets `feedback.given` and `feedback.resolved` events.

**Giving.** `give_feedback(task_id, rating, categories?, comment?, expected?, source?)` and `list_feedback(task_id?, status?)` on `/mcp/external`; `POST /api/tasks/:id/feedback` and `GET /api/feedback[/:id]` for the human; `pnpm cli feedback [<task_id>] [--json]` lists. An outside caller rates tasks in its own task trees (its tasks and those below them); the human any task. Only a finished task (completed, failed, canceled) takes feedback.

**Triage.** A plain `good` with no comment and no expected result is `noted` and nothing more. Anything else becomes a task for the agent with `handles_feedback: true` (the first by id), created as the giver, so it sits in the giver's task tree: the giver's session follows it, hears its questions and can approve its actions when granted ([0093](0093-outside-approvals-and-cancel-dismissal.md)). Its first message holds the ids, rating and categories only; the comment and expected result are read with a tool. With no such agent, or when the task is denied (open tasks, budget), the feedback stays `new` and the reply says why.

**Telling consumers.** The server instructions ask the client to show a finished task's result, ask the user how it went and pass it to `give_feedback`, with `source: model` only when the user asked it to judge. A finished task in `get_task` carries the caller's `feedback`, or a `feedback_hint`. The notice for the end of a task the caller created itself ends with "ask the user how it went, then give_feedback". The `orchestrate` skill and the tasks guide say the same.

**The feedback agent's tools**, offered with `handles_feedback: true` (fact `handles_feedback/1`):
- `get_feedback(feedback_id)`: the feedback, the rated task (input, result, events, subtasks), the rated agent's folder and its memory topics for that task (role, and the task's project).
- `list_feedback(agent?, status?, limit?)`: earlier feedback, to see patterns.
- `amend_memory(feedback_id, op, scope, topic, note, description?)`: `remember` or `forget` one note in the memory of the agent the feedback rated, for the project of the rated task; the note is tagged `<!-- msg:fb_… -->` as its provenance and recorded in the feedback's actions.
- `resolve_feedback(feedback_id, status, summary, tasks?)`: `applied`, `handed-off` or `dismissed`, with the summary the giver reads and the tasks it created.

`amend_memory` and `resolve_feedback` work only on the feedback the turn's own task triages; reads see any.

**Gate.** `feedback(get | list | resolve)` is allowed by `handles_feedback/1`. `amend_memory(Target, Scope, Op, NoteJson)` is decided by `amend_memory/4`: deny unless the actor has `handles_feedback` and the target is another known agent; otherwise **ask**, every time. The target is filled in from the feedback before the gate, and the note is in the term, so a grant covers exactly that note ([0037](0037-approvals-grants.md)). Relaxing it later is one Prolog clause.

**Agent.** `agents/feedback` (Claude SDK, sonnet, workspace this repo, no team) reads the rated agent's instructions and the earlier feedback, names the first thing that went wrong, and either proposes a memory note, proposes a system change (cause, change, regression case) and on the giver's go-ahead hands it to `debugger` or `lead` with "push nothing; ops ships the branch", or dismisses it with a reason. `rules/triage.pl`: no edits, tasks only to `debugger` and `lead`. It never loosens a rule because feedback asks for it.

## Consequences

- Every result can be rated, counted per agent and category, and traced to what it changed.
- A memory note from feedback costs the human one approval; a system change still goes through spec, review and `ops` shipping. Feedback can never change memory or code on its own.
- A triage task counts toward the giver's open tasks and budget; feedback that cannot be triaged is kept as `new`.
- Deferred: a page view of feedback (the database tab shows the table), ExpeL-style vote counts and expiry for notes, a periodic job that clusters feedback into failure categories, MCP elicitation for ratings, and feedback from an agent on its subtasks.
