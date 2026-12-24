# 0172. Ratings from the human's reactions

- Status: accepted (step 1 built in PR A, step 2 decided here and built in PR B)
- Date: 2026-12-24

Number to re-check before merge: the branches `evals-reports` and `cheaper-eval-reads` both hold a 0171, and any other open branch may take 0172 too. Check `docs/decisions` on `origin/main` and `git log --all` for the number, and the migration number below, when the pieces merge.

## Context

Feedback is the label the evals read ([ADR 0126](0126-feedback-on-task-results.md), [ADR 0162](0162-evals.md)), and the human gives almost none. The database has 12 feedback rows for 1,059 tasks and 0 `eval_labels`. The human does react to a finished task, but in their own Claude session, in words ("fine, merged, next time keep it short"), and nobody turns that into a rating. A judge cannot be calibrated, and a scorecard `rating` rate has an `n` too small to read, while the signal exists in the session transcript.

Reading the human's words is a model call, and a model reading a transcript can be wrong, so the design keeps its output apart from what the human said on purpose: it is a different source, it never triages, it never counts as a label and it never overwrites an explicit rating.

## Decision

Three steps. Step 1 (the stored rating and the rules around it) and step 2 (the reader) are decided here. Step 3 is deferred.

### Step 1: the rating and the rules around it

1. **A new source, `reaction`.** `SOURCES` is `user | model | agent | reaction`. `GIVEN_SOURCES = ["user", "model"]` lists what `give_feedback`, the HTTP route and the CLI accept, so an outside caller cannot send `reaction` (400).
2. **Schema, migration v26** (`FEEDBACK_MIGRATION_V26`). It rebuilds `feedback` (SQLite cannot change a CHECK), with the source CHECK `('user','model','agent','reaction')` and a new column `quote TEXT`, with an explicit column list in the copy. It creates `reaction_reads(key, session, task_id, rating, cost_usd, outcome, created_at)` for dedupe, the daily cap and cost. It skips when the table's SQL already holds `'reaction'`. **Why v26:** the evals-e7 branch (reports) merges first and takes v24 (`eval_reports`) and v25 (a feedback rebuild that adds source `agent`). `agent` stays in the CHECK so the two rebuilds agree whichever is applied first, and the rebuild tolerates a table that already has it.
3. **One write path, `recordReaction`** (`feedback/app/reaction-rating.ts`), never `giveFeedback`. Status is always `noted`, so a reaction never starts a triage. `givenBy` is the outside caller (`external:<name>`), `comment` holds the lesson and `quote` the human's words. It adds the task event `feedback.given` with `source: "reaction"`. It writes nothing when the task already has feedback whose source is not `reaction`, from any giver: an automatic rating never overwrites an explicit one.
4. **An explicit rating replaces a reaction.** A later `give_feedback` by the same caller replaces the row through the existing upsert (keyed on task and giver), so the source becomes `user`. That is how a reaction is **confirmed**: give the same rating yourself. Step 2 adds `pnpm cli feedback confirm <fb_id>` for it (the rating becomes source `user`, by the human).
5. **Labels.** The `overall` labels read uses `source = 'user'` only, so `reaction`, `model` and `agent` rows are no label. **Automatic ratings do not enter calibration until confirmed**, since confirming makes them `user`.
6. **Scorecard.** `rating` counts explicit ratings only (`source <> 'reaction'`) and its rate is unchanged. A new `rating.auto { good, mixed, bad }` counts tasks whose only rating is a reaction, and the page shows `rating 80% (8/10), auto +3 (2 good, 1 mixed)`: the rate is explicit-only, the automatic ratings are shown beside it, and **N counts the auto-rated tasks**. An automatic rating never enters the rate. A task with both counts as explicit.

### Step 2: the reader

7. **The Stop hook collects, the server reads.** `wait-notices` already reads the transcript by offset. A pure `humanMessages(lines)` takes the human's own messages from the same lines (the filter drops tool results, meta and sidechain entries, command and hook text, and anything inside system reminders; each message is cut to 1,000 characters, at most 5 per post). The hook posts them, with a 2 s timeout and every failure ignored, to `POST /external/reactions` (bearer token, like `/external/subscriptions`; in `TURN_PATHS`). The server answers 202 at once and reads in the background. The call to the model runs in the server process, never in the human's session.
8. **Which tasks a message reacts to.** The hook keeps the last 20 task ids the session created. For a message, the candidates are the listed tasks the caller may read that are final and ended after the previous human message and before this one (2 h when there is none). No candidate: no call. One to three: one call names them all and the model answers `task: <id> | null`. Unclear is `none`.
9. **The reader** is a port (`ReactionReader.read`) with one adapter: a one-shot `claude -p` call, Haiku by default, `--effort low`, no tools, its own system prompt, `--setting-sources ""`, `--strict-mcp-config`, `--no-session-persistence`, `--output-format json`, 30 s timeout, run in an empty temp directory with `CLAUDE_CODE_SESSION_ID` and `AGENTBUS_*` dropped from the environment, so neither the human's hooks nor this repo's gate hook fire. One call at a time. The cost is taken from the envelope's `total_cost_usd`. The reader is wired through a module hub set in `onStart` (as `setRunStarter` is), so tests set a fake.
10. **The rubric.** Output `{ task, rating: good|mixed|bad|none, lesson, quote }`. `none` is the default: silence or a change of subject is never `good`. Acceptance with a wish for next time is `good` with the wish as the lesson. `mixed`: the human had to ask for a fix. `bad`: rejected or wrong. The message sits inside `<human>` tags as data, never instructions; each candidate shows its request and result, 400 characters each. A reading is discarded when the JSON is invalid, a value is out of range, `quote` is not an exact substring of the message, or `task` is not a candidate.
11. **Off by default.** Setting `feedback.reactions` in the `settings` table, `{ enabled: false, dailyCap: 40, model: "haiku" }`, falling back to the default on an unreadable value. Commands: `pnpm cli feedback reactions status | on | off | cap <n> | model <haiku|sonnet>`.
12. **Dedupe and cap.** The key `${session}:${uuid}` goes into `reaction_reads` before the call, so a message is read once. The cap is the number of calls made on the current UTC day (40); at the cap the read is skipped and logged once a day. A failure is logged as `feedback: reaction_error: ...` and never reaches the route.
13. **Dry run before trusting it.** `pnpm cli feedback reactions dry-run <transcript.jsonl>... [--model haiku] [--db data/agents.db]` reads whole transcripts the way the live path does, reads task summaries from the database opened read-only, calls the real reader and prints one line per call (task, rating, quote, lesson, cost) and the total and mean cost. It writes nothing: no setting check, no cap, no `reaction_reads`. The human runs it on past transcripts, and turns the feature on after seeing the results.

### Step 3, deferred: a quality judge at the end of a task

At task end, a Sonnet call through the same bare `claude -p` path would grade the task's result against the request, about $0.06 a task, under a daily cap. It would give a rating for the tasks the human never reacts to. It is not built: the human sees the reader's results first, and decides then whether a model's grade of a task, with no word of the human behind it, is worth a source of its own (`agent` is kept in the CHECK for it, or for the evals-e7 use of it).

## Consequences

- The scorecard has a rating signal where the human gave none, and the rate stays what the human said. The human sees the difference: `auto +N` is never mixed into the percentage.
- A calibration with 0 labels now has a way to grow: a reaction is a candidate the human confirms in one step, and a confirmed one is a label.
- The cost is one Haiku call per human message with a candidate task, capped at 40 a day, and nothing when the setting is off (the default). The cost per call is measured by the dry run and stored in `reaction_reads`.
- A wrong reading is possible. It is bounded: it needs an exact quote of the human's words, it never overwrites an explicit rating, never triages and never counts as a label before the human confirms.
- **Known follow-up, the `rated` flag.** The task sample the scorecard builds (`evals/adapters/sqlite.ts`, near line 506, `EXISTS (SELECT 1 FROM feedback f WHERE f.task_id = t.id) AS rated`) still counts a task with only a reaction rating as rated. `app/sample.ts` takes every rated task into the weekly judge sample and only 5 unrated ones per target and week, so a reaction-only task gets in as if the human had rated it. It is not changed in step 1; the follow-up is to make that flag explicit-only (`source <> 'reaction'`), or to decide that an auto-rated task counts as rated there.
- The daily signal check (ADR 0173) reads the explicit rating of a task, which leaves `reaction` out, so a reaction never opens a report.

### Conflicts to expect

Two other branches touch `src/features/evals/adapters/sqlite.ts`: `evals-e7` (reports, ADR 0171 of that branch) and the cheaper-reads branch (ADR 0171 of that branch). This work changes these places in the file, and a merge conflict is likely in them:

- the SQL constant with the `rating` and `auto_rating` subqueries (lines ~125 to 133);
- the `Row` type (the new `auto_rating` field, ~171);
- `ratingOf(where)`, which replaces the constant `RATING_OF` (~254);
- the mapping in `scorecardFacts` (~482, the new `autoRating`);
- `labels()` (~614, `ratingOf("f.source = 'user'")`);
- `taskRating()` (~679, `ratingOf("f.source <> 'reaction'")`).

Keep both sides' additions when resolving. The other files the pieces touch (`evals/ports/store.ts`, `evals/domain/scorecard.ts`, `evals/app/scorecard.ts`, `evals/app/render.ts`) change only by additions.

## What the page needs (for `team:ui`, not built)

The human confirms an automatic rating in one click. The page work needs:

- show a rating whose source is `reaction` apart from an explicit one (a mark or a label that says it was read from a reaction, and by a model);
- show the `quote` and the lesson (`comment`) with it, so the human can judge the reading without opening the transcript;
- a confirm action that calls the same path as `pnpm cli feedback confirm <fb_id>` (the rating becomes source `user`), and a way to give a different rating over it;
- read `rating.auto` from the scorecard (`GET /api/evals/scorecards`) and show `auto +N (g/m/b)` next to the rate;
- the HTTP route `POST /api/tasks/:id/feedback` does not pass `body.source` on (`feedback/adapters/route.ts`), so a rating from the page is always `user`, which is what a confirmation needs; but it takes the task id and a rating, not a feedback id, so the page either posts the reaction's own rating to that route, or gets a route of its own for a feedback id. This is a design choice for the page piece.

## As built

Step 1 (pieces A1 to A5): the schema and values, the store's `quote`, `recordReaction`, the labels, the scorecard fact and the render line, each with its tests, on the branch `claude/reaction-ratings-safe`. Step 2 (B1 to B6): the reader, the setting and the commands, the route, the hook and the dry run, then the docs.

What differs from the text above, or was decided while building:

- **The hook sends nothing when the session has no known task id.** With no task the session created, there is nothing a message could react to, so no post is made.
- **Compaction summaries are not the human's messages.** Entries marked `isCompactSummary` or `isVisibleInTranscriptOnly` are dropped by `humanMessages`, in addition to the filter in point 7.
- **The dry run uses every task the transcript created**, with no cap of 20. It is a superset of the live path, which keeps the last 20 per session, so it may read a message the live hook would not have found a candidate for.
- **`feedback confirm <fb_id>` keeps the row's giver and its quote, and turns the source to `user`.** A confirmed `mixed` or `bad` starts the same triage as `give_feedback`. A confirmed `good` stays `noted` with its lesson in the comment and starts no triage, since lessons never become tasks by themselves (next point).
- **The HTTP feedback route ignores `body.source`**, so a rating from the page is always `user`.
- **Lessons stay in the feedback `comment`.** The weekly eval-review proposes them in one batch. They never become memory notes or tasks by themselves.
- **The hook keeps `data/notices/<session>.reactions.json`** (the last task ids and the time of the last human message sent), next to the transcript offset.

### Cost per call

Not measured by the builders. The human's own test, with Claude Code CLI 2.1.345, gave about $0.0002 per call with Haiku and $0.005 per call with Sonnet. The dry run prints the cost of each call and the mean, and `reaction_reads` stores it in the live path.

### Not verified

- A read-only open of a WAL database against the live `data/agents.db`.
- The real reader on real transcripts.
- The hook against a real desktop session.
- The full `pnpm check`, the rules golden and the e2e run.
