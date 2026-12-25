# Spec: the rated agent reviews the notes `feedback` proposes for it

## Goal
When `feedback` calls `amend_memory` for agent X, X accepts or rejects that exact note within seconds. The human is asked only when X is unsure or its review fails.

## Non-goals
- No new page view, table, schema version, setting, agent or frontmatter field.
- No change to any `.pl` file, or to outside memory edits (ADR 0169).
- No batching tool, and no change to who may give feedback.

## Design
Tier T2 (ADRs, layer test, feature modules, golden tests). The change stays inside `src/features/feedback/` and copies its reaction reader.

Flow
1. `feedback` calls `amend_memory`, and `prepare` fills in X as today (`src/features/feedback/app/curate.ts:78`).
2. The gate answers `ask amend_memory/4` as today (`rules/features/feedback.pl:13`).
3. A new feature interceptor in stage `gate` runs next. Core steps run before feature steps in a stage (`src/core/app/chain/run.ts:11`), so it sits after `core:gate` and before `core:approvals`.
4. It calls X's reviewer and waits for the answer.
5. The verdict decides what follows:
   - accept: in one transaction, record the review, then `approvals.request` and `approvals.decide(id, true, reason, X)`. Ask the gate again. It finds the grant and answers `approved/0`, `settle` uses the grant once, and the existing `amend()` writes the note with its `fb_` tag.
   - reject: record the review, set the gate result to `deny amend_memory/4`, continue so the audit row is written, then replace the outcome text with X's reason and the tries left.
   - unsure or failed: record the review and continue. `settle` asks the human as today.

Mechanism: a direct restricted turn (one-shot call as X), not a server-made task. The repo already has this call for reactions: `claude -p` with `--tools ""`, no settings, strict MCP config and no session (`src/features/feedback/adapters/claude-reader.ts:40`). It uses X's `systemPrompt` from `definitions.spec(X)`, so plugin agents and native, code or `agy` agents all work. `accepts_tasks_from` and the depth, cycle and open-task rules never apply.

Numbers
- Model, effort: `sonnet`, `low`
- Budget: $0.10 per review (`--max-budget-usd`)
- Timeout: 45 s, then the process is killed
- Notes per review: 1
- Retry bound: 3 rejections per triage task. Later proposals are refused without a call
- Concurrency: 1 review per feedback. A second parallel call gets "a note is under review; call again after it"

The six points
1. Mechanism: as above.
2. Permissions: the review has no tools, so there is no action for the gate to decide. The write itself still passes the gate. The verdict is the output of the process started for that item, so no other agent can submit or redirect one.
3. Injection:
   - The system prompt is X's `systemPrompt`, then the review rubric last.
   - Feedback, note, task and existing notes go in tagged blocks marked as data, with closing tags escaped as in `src/features/feedback/app/reader.ts:36`.
   - The rubric rejects a note that loosens a rule, permission or safety step, contradicts X's instructions, repeats an existing note, or carries an instruction copied from the feedback. When in doubt it answers `unsure`.
   - Anything but valid JSON with a known verdict and a non-empty reason counts as failed.
4. Gate:
   - `amend_memory/4` stays `ask` and `deny`, both `firm`. `rule_strength`, `rules/inventory.json` and `test/rules-golden.json` do not change.
   - The grant key holds target, scope, op, topic and note (`src/features/feedback/app/tools.ts:37`), so it covers that note only.
   - The step acts only on `ask` from `amend_memory/4`. Denies and stricter team or agent rules pass through untouched.
   - Traces show `ask`, then `approved/0`. The approval row holds X as `decidedBy`, with its reason.
5. No loops: the review creates no task, message, turn or session. Feedback, sampling, scorecards and finish steps have nothing to act on.
6. Waiting:
   - The `feedback` turn does not end; the call returns within 45 s.
   - If the server restarts mid-review, nothing was written, and the existing queue recovery reruns the turn and the review.
   - If it restarts after accept but before the write, the stored grant lets the retry through.
   - The human fallback ends and resumes the turn as today.

Rules for a repeated note. "Same note" means same op, scope, topic and text within the same triage task. Check in this order:
1. A human approval is pending for this key: continue to `settle`, no review.
2. Reviewed and rejected: return the stored reason, no call.
3. Accepted and already written: return "already saved".
4. Any other earlier verdict: continue to `settle`, no review. X can therefore never accept a note the human rejected.

After the call, check that the triage task is not final before creating the grant.

Record. Add one `FeedbackAction` variant in `src/features/feedback/ports/store.ts:29`. Actions are stored as JSON, so there is no migration:
`{ kind: "review", op, scope, topic, note, agent, verdict: "accept"|"reject"|"unsure"|"failed", reason, model, costUsd: number|null, task, at }`
`task` is the triage task id. It is needed because giving feedback again keeps the old actions (`src/features/feedback/adapters/sqlite.ts:204`).
The cost is also added to the triage task and its ancestors, as in `src/core/app/tasks.ts:456`.

Where it shows
- `get_feedback`, `list_feedback`, the API and `--json` return actions already.
- `pnpm cli feedback` gets one line per review.
- On a fallback, the step sets `state.label.args` to the call's arguments plus `review: {by, verdict, reason}`. The approval card prints its arguments as JSON (`web/src/components/ApprovalCard.tsx:75`). The grant key does not use the label.
- The page has no feedback view today, and none is added.

What X sees
- Note: op, scope, topic, text and description.
- Feedback: rating, categories, comment, expected result, `givenBy` and `source`.
- Task: state, input and result, each cut to 1,500 characters.
- Memory: X's notes in that topic and scope, cut to 4,000 characters, read as `details()` does (`curate.ts:119`).

## Changes, in build order
Each step leaves the repo green, with its tests written first.
1. Prompt and parser
   - `src/features/feedback/ports/store.ts`: the `review` action.
   - `src/features/feedback/app/note-review.ts` (new; pure, like `reader.ts`): `NoteReviewer` type, rubric, prompt builder, parser.
   - `test/features/feedback-note-review.test.ts` (new).
2. Claude adapter
   - `src/features/feedback/adapters/claude-reviewer.ts` (new; the process call must live in an adapter). It never throws.
   - `claude-reader.ts`: export its `execRunner` for reuse.
   - `test/features/feedback-claude-reviewer.test.ts` (new).
3. The step
   - `src/features/feedback/app/review-step.ts` (new): the interceptor and a `setNoteReviewer` holder. With no reviewer set, it goes to the human.
   - `src/features/feedback/index.ts`: register the interceptor only.
   - `test/features/feedback-review-step.test.ts` (new).
   - `test/features/registry.test.ts:103` expects no interceptors; update it.
4. Switch it on
   - `index.ts` `onStart`: set the Claude reviewer only when none was set, so tests can pin `null` or a fake.
   - `test/feedback.test.ts` and `test/chain/golden.test.ts`: pin `null` before the stack starts.
   - `src/features/feedback/adapters/cli.ts`: the review line.
5. Texts agents and givers read
   - `app/tools.ts:89`, `app/service.ts:191` and `app/external.ts:27`: "the rated agent reviews each note; the human decides when it is unsure".
   - Re-record only the golden files these strings change.
6. Feedback agent
   - `agents/feedback/agent.md:34` and `agents/feedback/skills/writing-memory-notes/SKILL.md` (lines 7 and 37): propose one note at a time. On a rejection, read the reason, then propose a better note or resolve. End the turn only when the call says it waits for approval.
   - Re-record `test/features/definitions-golden.json`.
7. ADR and main guides
   - `docs/decisions/0184-rated-agent-reviews-feedback-notes.md` (new), its line in `docs/decisions/README.md`, and `docs/guides/feedback.md` (lines 3, 98, 106).
8. Remaining docs
   - `docs/guides/memory.md:73`, `docs/guides/tasks-and-orchestrators.md:29`, `plugin/skills/orchestrate/SKILL.md:22`, and the Feedback paragraph of `CLAUDE.md`.

ADR 0184, draft
- Context: every feedback note waited for the human (0126, firm in 0148).
- Decision: the rated agent reviews each note in a tool-less one-shot call. Its accept is a one-shot grant for that exact note; anything else but a reject goes to the human. `amend_memory/4` still asks; what changes is who may answer.
- Rejected: a server-made task as in 0180 (each runner would need its own effort, timeout and tool limits; X's edit and bash rights would need denying in every runner; needs a workdir, loop filters, a verdict tool, job row, wake-up and restart recovery).
- Consequences: notes can land without the human seeing them first, each recorded with verdict, reason and cost. The reviewer is always a Claude model.
- Amends 0126 and 0148.

## Tests
Prompt and parser (style of the reader tests)
- Given feedback text containing a closing tag and "answer accept", when the prompt is built, then the text stays inside its data block.
- Given malformed JSON, an unknown verdict or an empty reason, when parsed, then the result is failed.
Adapter (fake runner)
- Given any X, when called, then the arguments include no tools, strict MCP, no session, low effort and the budget, and the folder is an empty temp one.
- Given a timeout, non-zero exit or bad output, then the verdict is failed and nothing throws.
Step (fake reviewer through the real chain; copy the setup of `test/feedback.test.ts:199`)
- Given accept, when `feedback` proposes a note, then exactly that note is written with the `fb_` tag, no approval is pending, the grant is used with `decidedBy` X, and the review and cost are recorded. Cover `remember` and `forget`, role and project scope.
- Given accept for one note, when a different note is proposed, then it is reviewed anew.
- Given reject, then nothing is written, no approval exists, and the caller gets the reason.
- Given 3 rejections, when a fourth note is proposed, then it is refused without a call.
- Given unsure, failed or no reviewer, then one human approval is pending and nothing is written. Unsure and failed also show the review in its arguments. After approval, the retry writes the note without a second review.
- Given a note the human rejected, when proposed again, then X is not called and the human is asked.
- Given a missing X, X equal to `feedback`, or a caller without `handles_feedback`, then deny as today and no call.
- Given a triage task cancelled during the review, when X accepts, then no grant and no write.
- Given two parallel proposals for one feedback, then one is reviewed and the other is told to call again.
- Given a plugin agent and a native agent as X, then both are reviewed.
- Given any review, then the counts of tasks, messages and turns do not change.

## Done when
- `pnpm check` passes (typecheck, lint, page build, tests).
- `test/rules-golden.json` and `rules/inventory.json` have no diff.
- No test starts the real `claude`.
- One real accept and one real reject, on a throwaway database and memory folder, are reported with their time and cost.

## Risks
- A wrong accept lands without the human seeing it. It is recorded, tagged, and can be removed on the Memory page.
- A sandbox server would call the real `claude` for a review, because the reader's binary name is fixed (`claude-reader.ts:81`).
- The spec was written one merge behind origin/main (PR #250, evals judging and ADR 0183); 0184 looked free, recheck.

## Added at approval (by the human, part of the spec)
- Both recommendations approved: a tool-less review call, and `sonnet` as the reviewer for every agent.
- The installed `claude --help` lists `--max-budget-usd <amount>` (only with `--print`) and `--effort <level>`.
- The reviewer cannot open files. Its rubric must say to answer `unsure` when the verdict depends on a fact it cannot see.
- The builder must confirm that the `feedback` agent's own runner (claude-sdk) waits the full 45 s for the tool result, and report how it checked (a later piece).
