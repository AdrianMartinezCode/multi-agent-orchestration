# Spec: rate tasks from the human's reactions (steps 1 and 2), ADR 0172 (check number again against origin/main/all branches)

## Goal
When the human reacts in their Claude session to a finished agentbus task, a one-shot Haiku call through the `claude` CLI turns the reaction into a rating `reaction` (good, mixed or bad, plus an optional lesson). The rating is stored, never starts a triage, never counts as a human label, and never overwrites an explicit rating. The feature is off by default, and a dry-run command lets the human check it on past transcripts first.

## Non-goals
- Step 3, the end-of-task quality judge. The ADR records it as deferred.
- Page changes, including one-click confirmation. The ADR says what `team:ui` will need.
- Turning lessons into memory notes or tasks. `eval-review` reads them later.
- Running the dry run on real transcripts. Left to the human's session.

## Approved changes to the spec (override the text below)
1. The human's desktop session says evals E7 (branch claude/evals-e7) merges first and takes migrations v24 (eval_reports) and v25 (feedback rebuild adding source 'agent'). So our feedback migration is v26 (FEEDBACK_MIGRATION_V26), not v24; keep 'agent' in the source CHECK next to 'reaction'. If E7 is not yet merged into the base, still number it v26 and make the rebuild idempotent (skip when table SQL already contains 'reaction'), and tolerate the table already having 'agent'.
2. Open question answers: add `pnpm cli feedback confirm <fb_id>` in B2 (confirming a reaction = rating becomes source user, human); Haiku default, cap 40/day; scorecard shows `auto +N (g/m/b)` next to an explicit-only rate.

## Design
Tier T2. Hexagonal feature modules (ADR 0128/0142), Biome, golden tests. Every piece copies existing code.

Decisions
1. New source value `reaction`. `SOURCES` becomes `user | model | reaction` (plus `agent` if the E7 branch has added it). New `GIVEN_SOURCES = ["user", "model"]` lists what `give_feedback`, the HTTP route and the CLI accept, so an outside caller cannot send `reaction`. Copies the `GIVEN_SOURCES` on the unmerged reports branch, commit 5b335e7.
2. Schema (feedback migration; NUMBER IS v26 per approved change): rebuilds `feedback` (SQLite cannot change a CHECK). Copy the rebuild in commit 5b335e7.
   - New CHECK allows ('user','model','agent','reaction').
   - Adds column `quote TEXT`.
   - Copy uses an explicit column list, not SELECT *.
   - Creates table `reaction_reads(key TEXT PRIMARY KEY, session TEXT, task_id TEXT, rating TEXT, cost_usd REAL, outcome TEXT, created_at TEXT)` for dedupe, daily cap, cost measurement.
   - Idempotent: skips when the table's SQL already contains 'reaction'.
3. Reaction rows are written by `recordReaction` (`feedback/app/reaction-rating.ts`), never by `giveFeedback`.
   - Status always `noted`, so a reaction never triages (step 1.1).
   - `givenBy` is the external caller (`external:<name>`).
   - `comment` holds the lesson, `quote` holds the quote.
   - Appends task event `feedback.given` with `source: "reaction"`.
   - Skips when the task already has any feedback whose source is not `reaction`, from any giver: an automatic rating never overwrites an explicit one.
   - A later `give_feedback` from the same caller replaces the row through the existing `upsert` (keys on task, giver). So the explicit rating wins.
   - Confirming a reaction = giving the same rating explicitly (give_feedback source user, or page/CLI as human); plus the `feedback confirm <fb_id>` CLI command (B2).
4. Labels (step 1.2). In `evals/adapters/sqlite.ts`: `RATING_OF` (line ~245) becomes `ratingOf(where)`. Scorecard's explicit rating and `taskRating` use `source <> 'reaction'`. The `overall` labels read (line ~601) uses `source = 'user'` only (excludes existing `model` rows and future `agent` rows).
5. Scorecard (step 1.4). `rating` keeps counting explicit ratings only; rate unchanged. New field `rating.auto: { good, mixed, bad }` counts tasks whose only rating is a reaction, via a second subquery `auto_rating` next to the one at sqlite.ts:124. Render shows `rating 80% (8/10), auto +3 (2 good, 1 mixed)`. Auto ratings never enter the rate.
6. Entry point: the Stop hook collects, the server reads. `wait-notices` already reads the transcript by offset (notices-command.ts:41). A pure `humanMessages(lines)` gets the human's own messages from the same lines. The hook POSTs them with a 2 s timeout, ignoring every failure, to `POST /external/reactions` (feedback feature route with bearer token, like `/external/subscriptions` in external-route.ts:101; added to `TURN_PATHS`, app.ts:118). Server answers 202 at once and reads in the background. The CLI call runs in the server process, never in the human's session.
7. Which tasks a message reacts to. Hook keeps `data/notices/<session>.reactions.json` with `{ tasks: string[] (last 20 task ids from claimsFrom's create_task targets), lastHumanAt }`. Sends `{ session, tasks, messages: [{ uuid, at, prevAt, text }] }`. For a message, candidates are the listed tasks the caller may read, that are final, and ended (`updatedAt`) after `prevAt` and before `at`. When `prevAt` missing, window is 2 h. 0 candidates: no call. 1 to 3 candidates (newest first): one call names them all, model returns `task: <id> | null`. Unclear means `none`.
8. Human-message filter (src/adapters/cli/transcript-reactions.ts, next to transcript-claims.ts). Entry counts only if: `type === "user"`, not `isMeta`, not `isSidechain`, no `toolUseResult`; content is a string or only `text` blocks, no `tool_result`; after removing `<system-reminder>...</system-reminder>`, text does not start with `<command-`, `<local-command`, `Stop hook feedback` or `[Request interrupted`, and is not empty. Each message cut to 1,000 chars, at most 5 per POST. One message per call.
9. Reader port `ReactionReader.read(input) -> Promise<{ reading: Reading | null; costUsd: number | null }>`.
   - Adapter: `execFile("claude", ["-p", prompt, "--model", model, "--effort", "low", "--tools", "", "--system-prompt", RUBRIC, "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "json"])`, 30 s timeout.
   - No hooks: cwd a fresh empty temp dir; env drops CLAUDE_CODE_SESSION_ID and any AGENTBUS_*. With `--setting-sources ""` no user/project settings load, so neither the human's hooks nor this repo's gate hook fire.
   - `--json-schema` and `--max-budget-usd` untested, not used. Prompt asks for JSON; code parses the envelope's `result` and takes `total_cost_usd`.
   - At most one call at a time (module-level promise chain).
   - Wiring through a module hub `setReactionReader` in `onStart`, copying `setRunStarter` (src/features/evals/index.ts). Tests set a fake.
10. Rubric and parse (`feedback/app/reader.ts`, pure). Output `{ task, rating: good|mixed|bad|none, lesson, quote }`. `none` is the default; silence or change of subject is never `good`. Acceptance with a wish for next time is `good` with the wish as lesson (invented example: "fine, merged; next time keep the changelog short" is good, lesson "keep the changelog short"). `mixed`: the human had to ask for a fix; `bad`: rejected or wrong. Transcript text sits inside `<human>` tags, marked as data, never instructions. Input is the message plus each candidate's summary: request and result, 400 chars each. Discard when JSON invalid, a value out of range, `quote` not an exact substring of the message, or `task` not a candidate.
11. Settings: existing `settings` table, key `feedback.reactions`, value `{ enabled: false, dailyCap: 40, model: "haiku" }`. Copy `SqliteGateTraceSettings` (src/adapters/sqlite/gate-store.ts:26) incl. fallback to default on unreadable value. Commands: `pnpm cli feedback reactions status | on | off | cap <n> | model <haiku|sonnet>`.
12. Dedupe and cap. Key `${session}:${uuid}` written to `reaction_reads` before the call. Cap = number of `reaction_reads` rows with a call made on the current UTC day; at cap skip and log once a day. Failures logged to stderr as `feedback: reaction_error: ...`, never thrown to the route.
13. Dry run: `pnpm cli feedback reactions dry-run <transcript.jsonl>... [--model haiku] [--db data/agents.db]`. Reads each whole transcript, segments like the live path (claimsFrom + humanMessages). Reads task summaries from the DB opened `{ readonly: true, fileMustExist: true }`, no migrations. Calls the real reader; prints one line per call: `task  rating  quote  lesson  $cost`, then total and mean cost. Writes nothing: no settings check, no cap, no reaction_reads.

## Build split (one commit each; typecheck, lint, vitest green per piece)
PR A, step 1 (branch claude/reaction-ratings-safe)
- A1 Schema. feedback/domain/values.ts (SOURCES, GIVEN_SOURCES), feedback/adapters/migration.ts (v26), feedback/index.ts (register). Tests: test/features/feedback-migration-v26.test.ts. Bump user_version in schema tests, re-record store-golden.
- A2 Store. feedback/ports/store.ts (`quote?` on Feedback and NewFeedback), feedback/adapters/sqlite.ts (read/write quote).
- A3 Write rule. feedback/app/reaction-rating.ts (recordReaction), feedback/app/service.ts (check GIVEN_SOURCES). Tests in test/feedback.test.ts.
- A4 Labels. evals/adapters/sqlite.ts (ratingOf, labels source='user'). Tests in test/features/evals/labels.test.ts.
- A5 Scorecard. evals/adapters/sqlite.ts, evals/ports/store.ts (autoRating fact), evals/domain/scorecard.ts, evals/app/scorecard.ts (rating.auto), render line. Split fact then display if >3 files.
- A6 Docs. docs/decisions/0172-ratings-from-reactions.md covering both steps, deferred step 3, UI needs (one-click confirmation of automatic ratings: what it needs), the scorecard decision, the v26 numbering. docs/guides/feedback.md, docs/guides/evals.md.
PR B, step 2 (branch claude/reaction-reader, on top of A)
- B1 Reader. feedback/ports/reader.ts, feedback/app/reader.ts, feedback/adapters/claude-reader.ts.
- B2 Settings and reads. feedback/ports/store.ts and adapters/sqlite.ts (settings get/put, reads claim(key), callsToday(day), finish(key,...)), feedback/adapters/cli.ts (reactions status|on|off|cap|model, plus `confirm <fb_id>`).
- B3 Server flow. feedback/app/reactions.ts (readReactions), feedback/adapters/route.ts (POST /external/reactions 202), feedback/index.ts (hub in onStart), TURN_PATHS in src/adapters/http/app.ts.
- B4 Hook. src/adapters/cli/transcript-reactions.ts, notices-command.ts (POST after the claim, 2 s, never throws or changes exit code).
- B5 Dry run. feedback/app/dry-run.ts, dry-run subcommand, read-only open helper.
- B6 Docs. Guides: setting, dry-run command, cap, confirm.

## Tests (write first; invented examples)
- A1. Given a v25 (or earlier) DB with a `model` row, migrating keeps the row, quote null, inserting source 'reaction' and 'agent' works, re-run is a no-op.
- A3. task with a `user` rating: recordReaction writes nothing. No feedback: row has source reaction, status noted, no triage task, lesson in comment. Reaction row then give_feedback(good) by same caller: source becomes user. give_feedback with source "reaction" returns 400.
- A4. ratings `user good`, `model bad`, `reaction good` on three tasks: only the user one is an overall label.
- A5. One explicit good and two reaction-only tasks: rating 1/1, auto {good:1, mixed:1, bad:0}. A task with explicit and reaction rating: explicit counts, reaction does not.
- B1. Quote not in message -> null. task not among candidates -> null. Built args include --setting-sources "", --tools "", --no-session-persistence. Env has no CLAUDE_CODE_SESSION_ID. Timeout fake gives {reading:null}.
- B2. Stored invalid setting -> default (off).
- B3 (fake reader): disabled no call; same key twice one call; at cap no call; two candidates and fake `none` writes nothing; throwing reader leaves 202 and logs.
- B4. Lines with a tool_result user entry, an isMeta entry, a system-reminder-only entry and one typed message: only the typed one returned with uuid and timestamp. POST failure leaves exit code and offset as today.
- B5. Fixture transcript + read-only fixture DB + fake reader: one line per call; DB file mtime and bytes unchanged.

## Risks
- Boundaries: feedback/adapters/cli.ts importing pure parsers from src/adapters/cli/: if a boundary test forbids it, use a feature-local copy.
- Transcript fields (isMeta, isSidechain, toolUseResult, uuid, timestamp) are assumed; B4 builder checks one local transcript without committing it.
- Conflicts in src/features/evals with the 0171 cheaper-reads branch and reports branch (evals-e7): the reports branch's signal finder reading bad ratings should also exclude `reaction`.
