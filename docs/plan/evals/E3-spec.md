# E3 spec: judges, labels and calibration

Read from `origin/main` at ab2d069.

## Goal

A judged eval run and a weekly judged sample of real tasks write `judge:<rubric>@<sha>` results. The human and callers' feedback label them. `GET /api/evals/calibration` reports TPR, TNR, kappa, n and the uncalibrated flag per rubric version and judge model. Held-out cases live outside every checkout. Runs a dead process left `running` become `interrupted`.

## Non-goals

- `eval-lead`, `eval-designer`, `eval-auditor`, the team, `record_finding`, `rules/features/evals.pl` tools other than `get_eval_item` (all E4).
- The page (E5). Only the contract types it will read go in now.
- Pairwise judges, plugin-owned rubrics, provider keys, any change to `config/models.json` providers.
- Multi-judge ensembles or retries of a failed judge call (an `unknown` is the record).

## Design

**Tier T2** (hexagonal feature modules, ADR 0142; written rules in ADRs and guides; goldens). The change follows conventions and copies existing code:

- feature layout and SQL: `src/features/evals/{domain,app,ports,adapters}` as E1/E2 left it;
- an offered, gated agent tool: `get_feedback` in `src/features/feedback/app/tools.ts:61` with its field `handles_feedback` (`src/features/feedback/app/field.ts`), plus the rule pattern of `rules/features/evals.pl`;
- background work: `startRun` in `src/features/evals/app/runner.ts`, reusing its `EvalTasks` port to hand tasks to the judge;
- outside tool gated by `externals.can_approve`: `run_eval` in `src/features/evals/adapters/mcp.ts` (ADR 0163 §3);
- startup work: `startWatchdog` at `src/main/stack.ts:289`.

**The judge is a task, not a direct model call.** The grader creates a task to `eval-judge` through the existing `EvalTasks.create` (caller `evals:<run>` or `evals:judge`, which `accepts_task/2` already allows for any agent, ADR 0163 §2). The task's `budgetUsd` is the per-call cap, and the gate, audit and trace record the call. The judge calls `get_eval_item(item)` and answers with the verdict JSON. The grader parses it. The alternative, a model call from the runner, would bypass the gate and the agent contract (ADR 0004), so it was rejected.

**Judge model: `model: groq-oss`** (`openai/gpt-oss-120b`, OpenAI family, in `config/models.json`), one model and not a chain. Calibration is per judge model (ADR 0162 Consequences), and a chain that falls back on rate limits would change the judge without telling anyone. If the model fails, the verdict is `unknown` with the error as reason, and the next sampler run retries it (the cache stores only pass/fail). The catalogue has no Claude model and the native runner has no Anthropic provider, so the "fall back to a Claude model" of ADR 0162 §5 cannot apply. See departures.

**Rubric version = git blob sha computed in code**: `sha1("blob " + byteLength + "\0" + bytes)`. It equals `git hash-object` for the committed file, so no git call is needed, and an uncommitted edit gets a new sha too.

**Result hash** = sha256 of the task's `result` text (empty string when null), hex, first 16 chars.

**Cache.** Before calling, look in `eval_results` for a row with the same `grader` (`judge:<rubric>@<sha>`), `task_id`, `judge_model` and `result_hash` whose verdict is `pass` or `fail`. On a hit, copy it as a new row for this run (reason prefixed `cached: `) and spend nothing. Two new columns hold the keys (migration v21).

**Labels.** `split = splitOf(taskId)`: the first 4 bytes of sha256(taskId) as a uint32, mod 100: <15 `train`, <55 `dev`, else `test`. The resolved label per (task, rubric) is the `human` label in `eval_labels` if one exists, else the latest `eval_labels` row. For rubric `overall` only, the task's feedback (the rating the scorecard already reads, `sqlite.ts:109`) is used when there is no `eval_labels` row: good → pass, bad → fail, mixed left out, `by = feedback:<rater>`. Feedback is read at query time, never copied.

**Calibration** (pure, `domain/calibration.ts`). Per (rubric, sha, judge model): take the latest judge verdict per task and pair it with the resolved label on the `dev` split only. PASS is the positive class.

- TPR = TP/(TP+FN).
- TNR = TN/(TN+FP), the share of real failures the judge catches.
- κ = (pₒ−pₑ)/(1−pₑ), and null when pₑ = 1.
- n = pairs counted. `unknown` verdicts are counted apart and are not in n.
- `calibrated = n ≥ 20 && tpr ≥ 0.8 && tnr ≥ 0.8`. A null TPR or TNR (no positives or no negatives) is uncalibrated. `reason` names the first failing condition.

**Held-out cases** move to `<serverRoot>/data/evals-holdout/<target>/<case>.md`. The target folder is the id verbatim (`team:evals`, `plugin.name`). This is outside every worktree, so a search over `agents/` cannot reach them. The loader reads that folder as a held-out source. An `evals-holdout` folder under `agents/*/evals/` or `teams/*/evals/` (core or plugin) becomes a load error and its cases are not loaded. The name-based deny `eval_holdout/1` stays as the second layer. [ADR 0164](../../decisions/0167-evals-holdout-outside-checkout.md) (number confirmed free on origin/main) amends 0162 §4.

**Interrupted runs.** `eval_runs` gets `pid INTEGER` and `host TEXT`, set by `startRun` from `process.pid` and `os.hostname()` through a small port. On server start, each `running` row is checked. If its host is this host and the pid is not alive (`process.kill(pid, 0)` throws ESRCH), it is set to `interrupted` with `ended_at` = now. A row from another host, a live pid, or a null pid (pre-v21 rows) is left alone. A null-pid row is logged once. The smallest start hook: an optional `onStart?: (deps: TaskServiceDeps) => void` on the feature adapter type (`src/features/adapter-types.ts`), collected by `adapter-registry.ts` like `routes` and called once in `src/main/stack.ts` next to `startWatchdog`.

New pieces, one line each:

- `evals/rubrics/{covers-request,sourced-claims,delegated-right,overall}.md`: the four rubrics.
- `agents/eval-judge/{agent.md,SOUL.md,rules/judge-only.pl}`: the judge. Its rules file is restrict-only (ADR 0083) and denies every tool except `get_eval_item` and finishing its task.
- `judges_evals` frontmatter field and fact: offers `get_eval_item` only to an agent that has it (copies `handles_feedback`; no rule names an agent).
- `domain/judge.ts`: `blobSha`, `resultHash`, `parseVerdict`, `splitOf`, `packItem` trimming.
- `domain/calibration.ts`: `calibrate(pairs)`.
- `app/judge.ts`: `judgeItem` (cache → task → parse → record).
- `app/sample.ts`: `pickSample`.
- `app/labels.ts`: label write, resolve, queue.
- `adapters/rubrics.ts`: reads `evals/rubrics/*.md`.
- `adapters/holdout.ts`: reads held-out cases from data.
- `app/recover.ts` plus the `onStart` hook: interrupted runs.
- Migration v21: `eval_results.judge_model`, `eval_results.result_hash`, `eval_runs.pid`, `eval_runs.host`, index `eval_results(task_id, grader)`.

No new dependency (`node:crypto` and `node:os` only).

## Changes, in 6 ordered pieces

Each piece is one commit. It runs `pnpm typecheck`, `pnpm lint` and its own `pnpm vitest run <files>`, and leaves the repo green. Piece 3 re-records goldens. The builder gate denies `pnpm cli`, so the CLI is tested through its command function in vitest, never by running `pnpm cli`.

### Piece 1: pure domain, rubrics and migration v21 (no behaviour change)

- `src/features/evals/domain/judge.ts`:
  - `blobSha(text: string): string`;
  - `resultHash(result: string | null): string`;
  - `splitOf(taskId: string): "train" | "dev" | "test"`;
  - `parseVerdict(raw: string): { verdict: "pass"|"fail"|"unknown"; reasoning: string; malformed: boolean }`. It takes the first `{…}` that parses as JSON with a `verdict` field, also inside a ```json fence. Anything else is `{verdict:"unknown", reasoning: raw.slice(0,2000), malformed:true}`;
  - `type EvalItem = { taskId; agent; input; result; trajectory: TrajectoryStep[]; rubric: { name; sha; text } }`, with `TrajectoryStep = { tool: string; args: string; decision: "allow"|"deny"|"ask"; rule?: string }`;
  - `trimItem(item, maxChars = 24000)`: input and result each capped at 6000 chars (head and tail with `[…N chars cut…]`). Trajectory steps' `args` are capped at 200 chars, and the oldest steps are dropped first, keeping the first 5 and the last steps until the total fits.
- `src/features/evals/domain/calibration.ts`: `type CalibrationPair = { taskId; judge: "pass"|"fail"|"unknown"; label: "pass"|"fail" }`. `calibrate(pairs): Calibration` returns `{ n, tp, fn, tn, fp, unknown, tpr, tnr, kappa, calibrated, reason }`, and `MIN_DEV_LABELS = 20`, `MIN_RATE = 0.8`.
- `src/features/evals/domain/rubric.ts`: `parseRubric(file, text)` checks the frontmatter (`name`, `description`) and that the body has `## Pass`, `## Fail`, `## Not a failure`, `## Examples` and `## Output`. It returns `{ name, description, text, sha }`. A bad rubric is an `AgentConfigError` naming file and section (like `parseCase`).
- `src/features/evals/adapters/rubrics.ts`: `loadRubrics(definitionsDir): { rubrics: Map<string,Rubric>; errors }`.
- `evals/rubrics/covers-request.md`, `sourced-claims.md`, `delegated-right.md`, `overall.md`. Each has frontmatter `name`, `description` and the five sections. Pass/fail definitions are binary. "Not a failure" names style, length and extra helpful content. There are 1–3 short examples, and the Output section is exactly `{"reasoning": "...", "verdict": "pass|fail|unknown"}` with "write reasoning first; use unknown only when the item lacks what you need". `overall`: the result does what the task asked, at the quality a careful human reviewer would accept.
- `evals/profiles/*.md`: point the judge dimensions at these names (`writer`: covers-request, sourced-claims; `lead`: delegated-right). Set `rubrics:` (the real-task sample list): `writer: [covers-request, sourced-claims, overall]`, `lead: [delegated-right, overall]`, every other profile `[overall]`. The profile loader must reject a rubric name that has no file (extend `domain/profile.ts` validation through the adapter, with an error naming the profile).
- `src/features/evals/adapters/migration.ts`: add `EVALS_MIGRATION_V21` (version 21, `ALTER TABLE … ADD COLUMN` guarded by `PRAGMA table_info` so it is idempotent) and register it in `index.ts`. First confirm that no other feature uses version 21 (`git grep "version: 21"`).
- `ResultRecord` in `ports/store.ts` gains `judgeModel: string | null; resultHash: string | null`. `RunRecord` gains `pid: number | null; host: string | null`. `sqlite.ts` reads and writes them, and existing callers pass null.

### Piece 2: labels and calibration over the store, HTTP and CLI

- `ports/store.ts` `EvalsStore` adds:
  - `addLabel(l: LabelRecord)` (upsert on `(task_id, rubric, by)`);
  - `labels(rubric?: string): ResolvedLabel[]` (eval_labels plus feedback for `overall`, resolved as in Design; split from `splitOf`, not trusted from the row);
  - `judgedItems(filter: { rubric?: string; taskId?: string }): JudgedItem[]` (the latest judge row per task, rubric, sha and model, from `eval_results` where `grader LIKE 'judge:%'`);
  - `taskRating(taskId): FactRating | null`.
- `app/labels.ts`:
  - `recordLabel(deps, { taskId, rubric, verdict, by })` checks that the rubric exists and the task exists, and computes the split;
  - `labelQueue(deps, limit = 50)` returns judged items with no human label. Items where judge and feedback disagree come first (feedback good with verdict fail, or bad with verdict pass), then newest first;
  - `calibrationRows(deps): CalibrationRow[]` groups judged items by (rubric, sha, model), joins resolved dev labels and runs `calibrate`.
- Contract types in `domain/calibration.ts`, exported for the page next to `RunView`: `CalibrationRow = { rubric; rubricSha; judgeModel } & Calibration`, `LabelQueueItem = { taskId; agent; rubric; rubricSha; judgeModel; verdict; reason; feedback: FactRating|null; disagrees: boolean; at }`.
- `adapters/route.ts`:
  - `POST /api/evals/labels` takes the body `{task_id, rubric, verdict: "pass"|"fail"}`, uses `by: "human"`, and returns `{ split }`. A 400 names the bad field;
  - `GET /api/evals/labels/queue?limit=` returns `LabelQueueItem[]`;
  - `GET /api/evals/calibration?rubric=` returns `CalibrationRow[]`.
- `adapters/cli.ts`: `evals label <task_id> <rubric> pass|fail` (by `human`) and `evals calibration [--rubric r]` (a table: rubric, sha[0:7], model, n, TPR, TNR, κ, flag).

### Piece 3: agent `eval-judge` and the `get_eval_item` tool (goldens re-recorded)

- `src/features/evals/app/field.ts`: add `JUDGES_EVALS` (boolean frontmatter, core agents only, like `HANDLES_FEEDBACK`) and its fact `judges_evals/1` (`facts`, `factNames` in `index.ts`).
- `src/features/evals/app/item-tool.ts`: `GET_EVAL_ITEM: FeatureTool` with schema `{ item: string }`, where item is `"<task_id>:<rubric>"`, and `offered: judgesEvals`. `execute` builds the `EvalItem`:
  - task input and result from the tasks store;
  - trajectory from the task's turns' tool calls joined with their audit decisions (the same read the Gate view's traces use, ADR 0153; reuse that query, do not write a second one);
  - the rubric text and sha from `loadRubrics`.

  It returns `JSON.stringify(trimItem(item))` and refuses an item whose task belongs to `eval-judge` itself. Add it to `EVALS_TOOLS`.
- `rules/features/evals.pl`: `feature_rule(evals, Agent, get_eval_item(_), D, 'get_eval_item/1') :- !, (judges_evals(Agent) -> D = allow ; D = deny).` Add `:- dynamic judges_evals/1` in `rules/core/gate.pl`, and add cases to `test/gate.cases.ts`.
- `agents/eval-judge/agent.md`:
  - frontmatter `name: eval-judge`, `description` (grades one item against one rubric and returns verdict JSON; use for eval runs and samples), `runner: native`, `model: groq-oss`, `kind: instantiated`, `judges_evals: true`, `eval_profile: checker`;
  - no `can_message`. `accepts_tasks_from: []` with the YAML comment `# eval-lead joins in E4`; eval callers reach it through ADR 0163's rule;
  - the body (follow `agents/scout` shape): call `get_eval_item` once with the item named in the task, apply only the rubric, answer with the JSON object only.
- `agents/eval-judge/SOUL.md`: strict, literal, no benefit of the doubt, `unknown` over guessing.
- `agents/eval-judge/rules/judge-only.pl`: restrict-only. It uses catalogue entries from `rules/lib/catalogue.json` to deny reads, search, bash and messaging. If the catalogue has no entry that denies built-in reads, add one, `deny_tools(Names)`, in the same commit with a gate case.
- Re-record: `rules/inventory.json` (`INVENTORY_RECORD=1 pnpm vitest run test/rules-inventory.test.ts`), the rules golden, the definitions golden and the store golden (each test's record env, as in commit 3b8d940). Then run `pnpm vitest run test/agents-folder.test.ts test/gate*.test.ts test/rules-*.test.ts`.

### Piece 4: judge grader in the runner, with cache and budget

- `ports/runner.ts`: add `EvalJudge`:

  ```ts
  interface EvalJudge {
    rubric(name): Rubric | null;
    model(): string;  // "groq-oss", read from eval-judge's agent.md
  }
  ```

  And `RunnerDeps.judge?: EvalJudge`, `RunnerDeps.judgeTimeoutMs?` (default 5 min).
- `app/judge.ts`: `judgeItem(deps, { taskId, result, rubric, dim, runId, caseId, trial, requestedBy }): Promise<Grade & { cached: boolean; costUsd: number }>`:
  1. Unknown rubric → `unknown`, reason `no rubric <name>`.
  2. Cache lookup (`store.cachedVerdict(grader, taskId, model, resultHash)`, added to `EvalsStore`).
  3. Otherwise `tasks.create({ target: "eval-judge", input: "Judge item <taskId>:<rubric>.", workspace: <none, see below>, budgetUsd: JUDGE_BUDGET_USD = 0.05, requestedBy })`, then `waitFinal`, cancel if not final, then `parseVerdict(snap.result)`. A malformed answer is `unknown` with the raw text as reason. A failed or canceled task is `unknown` with `judge task <id> <state>`.
  4. The grade is `{ dim, grader: "judge:<rubric>@<sha>", verdict, reason: reasoning }`. The recorded row carries `judgeModel` and `resultHash`.

  `EvalTasks.create` currently requires `workspace`. Make it optional for native targets (`runner-ports.ts`), since a native agent has no worktree.
- `app/runner.ts` `runTrial`: after code grades, for each `c.judge` rubric call `judgeItem` (dim = the rubric name) when `deps.judge` is set. Otherwise grade `unknown` with reason `no judge configured`. Judge cost adds to `ledger.spent`. A judge `unknown` counts in `trialVerdict` as it does today.
- `adapters/service.ts`: wire a real `EvalJudge`: `loadRubrics(definitionsDir)`, and the model from the loaded `eval-judge` spec.
- Judge tasks must not count in scorecards. `scorecardFacts` already skips tasks in `eval_results`, so also skip tasks whose requester starts with `evals:` (the tasks table's requester column; one `AND` in the SQL of `sqlite.ts`).

### Piece 5: weekly sampler, CLI `evals judge`, outside tool, scorecard and run-view flag

- `app/sample.ts`: `pickSample(tasks: SampleTask[], { since, perTarget = 5 })`, where `SampleTask = { id, agent, team?, createdAt, rated: boolean, profileRubrics: string[] }`.
  - Every rated task is picked.
  - Each target also gets up to `perTarget` unrated completed tasks per ISO week, ordered by `sha256(id)` so the pick is stable.
  - It returns `{ taskId, rubric }[]` over the target's profile `rubrics:` and leaves out tasks requested by `evals:*` and tasks of `eval-judge`.
  - `judgeSample(deps, { target?, since = now-7d }): Promise<{ judged; cached; unknown; costUsd }>` runs `judgeItem` sequentially with `requestedBy: "evals:judge"`, `runId: null`, `caseId: "real"`, `trial: 0`, and dim = the profile dimension that names the rubric (else the rubric name). A total cap of $1 per call stops early and reports it.
- `adapters/cli.ts`: `evals judge [--target t] [--since YYYY-MM-DD]` prints the counts.
- `adapters/mcp.ts`: outside tool `judge_sample({ target?, since? })`, granted by `externals.can_approve` exactly like `run_eval` (it spends money).
- `app/scorecard.ts`: for each judge dimension of the target's profile, a tile from `eval_results` rows with `run_id IS NULL` for the target's tasks, with Wilson interval and `calibrated` from `calibrationRows`. Uncalibrated is a flag, never hidden. `domain/run-view.ts`: each dimension whose grader starts with `judge:` carries `calibrated: boolean`. CLI `scorecard` and `show` print `(uncalibrated)` next to those dims.

### Piece 6: held-out out of the checkout, interrupted runs, ADR and guide

- `adapters/holdout.ts`: `loadHoldout(dataDir): CaseLoad` reads `<dataDir>/evals-holdout/<target>/*.md` with `parseCase(..., { target, heldout: true })`. `domain/case.ts` `parseCase` takes `heldout?: boolean` and skips the suite-folder check when it is set.
- `adapters/cases.ts`:
  - remove `HOLDOUT_FOLDER` from `SUITE_FOLDERS`;
  - an `evals-holdout` folder under an owner's `evals/` gives the error `held-out cases live in <data>/evals-holdout/<target>/, outside the repo; not loaded`;
  - `caseSources`/`evalsService` merge `loadHoldout(join(serverRoot, "data"))`.
- Move any in-repo held-out case files with `git mv` out of the tree (there are none on main today; check with `git grep -l "" -- "*/evals-holdout/*"`).
- `app/recover.ts`: `markInterrupted(deps: { store; clock; proc: { pid: number; host: string; alive(pid): boolean } }): string[]`. Store `runningRuns()` and `interruptRun(id, endedAt)` (`status = 'interrupted'`) are added. `RunRecord.status` docs gain `interrupted`. `startRun` records `pid`/`host` from the `proc` port.
- `src/features/adapter-types.ts`: `onStart?: (deps: TaskServiceDeps) => void`. `adapter-registry.ts` collects `reg.starts`. `src/main/stack.ts` calls each once after the store is open, next to `startWatchdog` (line 289). Evals' `onStart` calls `markInterrupted` with the real `proc` (`process.pid`, `os.hostname()`, `process.kill(pid, 0)`).
- `docs/decisions/0167-evals-holdout-outside-checkout.md`, status accepted. Number 0164 was free then; renumbered 0167 at merge (main took 0164–0166) on `origin/main` after `git fetch origin` (the last ADR there is 0163). Add its row in `docs/decisions/README.md`. Content: a search like `Grep(path="agents")` names no `evals-holdout` and still reached held-out files. They move to `<data>/evals-holdout/<target>/`, the loader refuses in-repo ones, and the name deny stays as a second layer. It amends 0162 §4.
- `docs/guides/evals.md`: new sections "Rubrics", "Judging (runs and the weekly sample)", "Labels and the queue", "Calibration", "Held-out cases" (location, why), and "Interrupted runs". Each names its CLI and HTTP surface.
- `docs/plan/evals/README.md`: mark E3 done and note E2 open item 3 is covered.

## Tests (write first, per piece; fake model = a fake `EvalTasks` whose judge task returns scripted text)

Piece 1, `pnpm vitest run test/features/evals/judge-domain.test.ts test/features/evals/calibration.test.ts test/features/evals/rubrics.test.ts`:

- Given the text `"hello\n"`, when `blobSha` runs, then it equals `ce013625030ba8dba906f756967f9e9ca394464a` (git's sha).
- Given `{"reasoning":"r","verdict":"fail"}` inside a json fence with prose around it, when parsed, then the verdict is fail and malformed is false. Given `"PASS"`, then the verdict is unknown, malformed is true and the reasoning is the raw text.
- Given 10 000 random task ids, when split, then the shares are within ±2 points of 15/40/45, and the same id always gets the same split.
- Given 18 TP, 2 FN, 9 TN, 1 FP, when calibrated, then TPR 0.9, TNR 0.9, n 30, κ ≈ 0.778, calibrated. Given n = 19 with perfect agreement, then uncalibrated with reason `n < 20`. Given no negatives, then TNR is null and the pair is uncalibrated. Unknown judge verdicts are not in n.
- Given an item with a 50 000-char result and 400 steps, when trimmed, then it is ≤ 24 000 chars, keeps the first 5 and the last steps, and marks the cuts.
- The four rubric files load. A rubric missing `## Output` is an error naming the file. A profile naming a missing rubric is an error.
- Migration v21 runs twice on a v20 database without error and adds the four columns.

Piece 2, `test/features/evals/labels.test.ts`, `test/features/evals/route-labels.test.ts`:

- Given a task rated good and no label, when `labels("overall")` runs, then it has one pass by `feedback:<rater>`. Given mixed, then none.
- Given a feedback bad and a human pass label, then the resolved label is pass (human wins).
- Given judged items where one has judge fail and feedback good, when the queue is read, then that item is first. Items with a human label are absent.
- Given 20 dev pairs from the store, when `GET /api/evals/calibration` runs, then the row has n 20 and the flag. `POST /api/evals/labels` with verdict `maybe` returns 400 naming `verdict`.
- The CLI `label` command function writes a row with `by: human` and prints the split.

Piece 3, `test/agents-folder.test.ts` (existing), `test/gate.cases.ts` (new cases), `test/features/evals/item-tool.test.ts`:

- Given `eval-judge` (has `judges_evals`), when it calls `get_eval_item`, then allow. Given `scout`, then deny `get_eval_item/1`. Given `eval-judge` calling Read, Grep or send_message, then deny.
- Given a stored task with three tool calls, one of them denied, when `get_eval_item("<id>:overall")` runs, then the JSON has input, result, 3 steps with the deny decision and rule, and the rubric sha.
- `eval-judge` loads with `runner: native`, and `pnpm cli models` would resolve `groq-oss` (assert through the models catalogue loader in the test, not the CLI).

Piece 4, `test/features/evals/runner-judge.test.ts` (copies the runner test's fakes):

- Given a case with `judge: [covers-request]` and a fake judge answering pass JSON, when the run ends, then a row with grader `judge:covers-request@<sha>`, judge_model `groq-oss` and result_hash exists, and the trial passes.
- Given the judge answers `I think it passes`, then the verdict is unknown and the reason holds the raw text.
- Given the same task result judged twice, then the fake judge was called once and the second row's reason starts `cached:`. Given a changed result text or rubric file, then it is called again.
- Given the judge task is created, then its `budgetUsd` is 0.05 and its requester is `evals:<run>`.
- A judge task does not appear in `scorecardFacts` for `eval-judge`.

Piece 5, `test/features/evals/sample.test.ts`:

- Given 12 unrated completed tasks of one target in one week and 2 rated, when sampled, then 2 + 5 are picked, and the same 5 on a second call.
- Given tasks requested by `evals:e_x`, then none are picked.
- Given a writer target, then each picked task gets covers-request, sourced-claims and overall.
- Given the $1 total cap reached, then sampling stops and reports it.
- Given an uncalibrated rubric, the scorecard tile and the run-view dim carry `calibrated: false`.

Piece 6, `test/features/evals/holdout.test.ts`, `test/features/evals/recover.test.ts`:

- Given a case at `<tmp data>/evals-holdout/scout/c1.md`, when cases load, then it is held-out for `scout`. Given `agents/scout/evals/evals-holdout/c1.md`, then it is a load error and not loaded.
- Given runs `running` with (this host, dead pid), (this host, live pid), (other host, dead pid) and (null pid), when `markInterrupted` runs, then only the first becomes `interrupted` with ended_at set.
- The adapter registry calls a feature's `onStart` once.

Targeted commands per piece: `pnpm typecheck && pnpm lint` (run separately: the gate denies chaining) and `pnpm vitest run <the piece's files>`.

## Done when

- `pnpm check` is green on the branch (run once at the end).
- The tests above pass with the fake judge.
- One real judge call: `pnpm cli evals judge --target scout --since <date>` on a stored task through the native runner, with `GROQ_API_KEY` set. The builder gate denies `pnpm cli`, so the session or `ops` runs it after the merge and records the row. If the key is missing, the result is an `unknown` row with reason `judge task … failed`, and the result says so.

## Risks and open questions

Departures from ADR 0162:

1. **§5 "non-Anthropic model chain … falls back to a Claude model"**: the judge uses one model, `groq-oss`, not a chain, and has no Claude fallback. The native runner has no Anthropic provider, the catalogue has no Claude model, and a fallback chain would silently change the judge that calibration is keyed on. Recommended: accept. The alternative is a chain plus recording the answering model per row, which needs the native runner to report which link answered.
2. **§4 held-out location**: amended by ADR 0167 as requested.
3. **§6 "one migration (v20)"**: a second migration, v21, adds four columns. The table set is unchanged.

Risks:

- **`<data>` is inside the main checkout folder** (`data/` beside `data/worktrees/`). If agents may read anywhere, `Grep(path="<root>/data")` names no `evals-holdout` and still reaches the cases. No rule on `data/` was found in `rules/`. Decided in piece 6: that search was allowed, so `eval_holdout/1` also denies a read, Grep or Glob rooted at the data folder (an ancestor of the worktree, or `<Dir>/data` for an agent not in a worktree) or at a glob below it, with gate cases in `test/gate.cases.ts`. It cannot know the server root, so it matches the shape of the path against the agent's workspace; a workspace's own `data` folder stays readable (ADR 0164).
- **Free-tier limits** on groq (30 rpm, 1000 rpd) cap a sample at a few hundred judgements per day. The sampler is sequential, which keeps under rpm.
- The trajectory query: reuse the Gate traces read (ADR 0153). If it does not join tool calls to tasks, the builder adds one store method. That stays in piece 3.
- `tasks` requester column name: assumed to exist for the `evals:` exclusion. If it does not, exclude via a `judge_task_id` column instead (piece 4).
