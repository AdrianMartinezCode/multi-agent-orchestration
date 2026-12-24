# L2 spec: automatic labelling by the eval-labeller agent

Status: approved spec (architect, tier T2). The approved changes block overrides the spec text where they differ.

## Approved changes

1. No `--target` flag and no shared `evals/cases/` folder exist or are to be added. `evals run <target>` reads `agents/<target>/evals/`. L3 will put its cases and per-configuration agent copies on its own branch. So correct the L3 recipe in the ADR and the plan: L3 adds agents/eval-labeller-<config>/evals/ cases per configuration copy. Cases need a check that reads the submitted verdict from the task result: confirm an existing check kind can do it, or add the smallest one that can (decide in the piece that touches checks, P5 or P7, and document it in the ADR).
2. No worktree is left behind per label. data/worktrees already has 400+ entries. Run the labeller without its own worktree if the runner allows it (it writes nothing). Otherwise remove the worktree when its task ends (completed, failed and retried attempts included). Test it.
3. Judged tasks often worked in other repos under the workspace root. The agent must read the repository of the judged task's `workspace` and its commits, read-only, with the same denials. If the clean way is to create the labelling task with that workspace, do that. A missing repo must not fail the task: it decides from the trace or answers unsure.
4. Tighten the cap: when checking the daily cap, count each running labelling task at its full budget (taskUsd or the task budget) plus today's spend of finished ones, so in-flight tasks cannot overrun the cap. Do not start a task if spent + running*budget + this budget > dailyUsd.
5. submit_label rejects pass or fail with no evidence (empty evidence list). Also deny the agent reads of docs/research/evals/ and any evals/ folder of an agent or team (agents/*/evals, teams/*/evals or wherever they live: grep), since they hold findings on named tasks and, in L3, expected answers. Block git show, git log -p and git grep reaching the same text through history if cheap (for example deny git commands with those paths, or restrict git to log --stat and show of the task's commits excluding those pathspecs); otherwise state the gap in the ADR.
6. Redacting the item's own trace is not needed. Leave out the page's re-run endpoint; the CLI covers it.
7. L3 will run on a second `serve` over a copy of the live database with seeded tasks inserted there. Nothing in the dispatcher or tools may assume the default database path or port: take paths and ports from the deps and config the server already passes.

## Approved additions (from page design)
1. GET /api/evals/labelling: each working item has startedAt, the time its current labelling task started.
2. The same route takes offset (one state can hold more than 200 items).
3. It also takes rubric, and counts then covers that rubric only.
4. After a human overrides an agent label, the item keeps agentVerdict, rationale, evidence and labelTaskId.
5. A human label given while a labelling task is running wins: the agent later submission must not replace it or bring the item back to another state. Test it.
Left out: cap reset time, judged task title, retry endpoint.

## Spec

Base: local branch claude/festive-williamson-6ce3e7; its docs/plan/evals-labelling/README.md "Decisions to hold" are settled.

### Goal

Each judged item (task, rubric) that has no human label and no agent label for the current rubric version becomes, with no click, one task for the new instantiated agent `eval-labeller`. That agent reads the evidence without seeing the judge or the rating and submits pass, fail or unsure. pass and fail are stored as a label under `eval-labeller`. API and CLI show each item's state, its labelling task and who labelled it. Calibration counts agent labels and says where its labels came from. The dispatcher is off by default and bounded.

### Non-goals

Labels page (L4), benchmark and reference set (L3), turning it on (L5). agents/eval-judge/agent.md (no edits; loop protection is in code). Changing judging, sampling or the human POST /api/evals/labels. A separate human-only calibration.

### Design

Copy existing code:

- Server-made task: reportHubFor (src/features/evals/adapters/reports.ts:55): applyTaskOps inside store.transaction, budget min(cap, spec.maxBudgetUsd), emits message_queued.
- Periodic check: startSignalCheck (adapters/signal-check.ts:150) with clock.every, started in onStart (src/features/evals/index.ts:61).
- Tool reaching server deps: module hub set in onStart (setRunStarter / setReportDeps).
- New agent-only gated tool: judges_evals field and fact (app/field.ts:21, evalsFacts), feature_rule in rules/features/evals.pl:17. Agent rules file copies agents/eval-judge/rules/judge-only.pl.
- Trace reading: taskTrace and heldOut (app/trace.ts:39,119), item header from buildItem (app/item.ts:40).

Main choice: a jobs table. One row per attempt, inserted in the SAME SQLite transaction as the task, UNIQUE(task_id, rubric, rubric_sha, attempt): a restart never loses an item or makes a second task. The row also holds the rationale and evidence of an `unsure` (no label).

Requester `evals:label`: labelling tasks are created with requestedBy "evals:label". Existing "not an eval trial" filters already drop evals:* (sampling app/sample.ts:51, adapters/sqlite.ts:556; scorecards and signal checks; inbox replies core/app/tasks.ts:82). Loop protection also: buildItem refuses tasks of eval-labeller; dispatcher skips items whose task agent is eval-judge or eval-labeller; heldOut treats evals:label as a run with no suite (suiteOf("label") is null).

Rubric versions: item = (task, rubric). Current version = blob sha of evals/rubrics/<rubric>.md now. Agent reads the current rubric text; its label stores rubric_sha. An agent label pairs in calibration only with judge rows of the same rubricSha; human and feedback labels pair with every version as today. When the rubric changes, an item whose agent label has an older sha goes back to queued and is labelled again; the new label replaces the old (UNIQUE(task_id, rubric, by)).

Blindness: agent has no runs_evals role (no list_label_queue, get_calibration, get_scorecard, get_eval_run), no judges_evals, no memory tools. One read tool get_label_item returns only: item input, result, full trace (paged), rubric text and sha, list of the task's descendants (id, agent, state), the item task's branch/worktree name. It may page the trace of any descendant via task_id. Scope never includes the parent (where the caller's rating lives). Its rules allow Read/Grep/Glob and git log/show/grep, deny paths under data/ and ~/.claude. No messaging, no ask_human. Task input names only the item ref. (get_task_trace and get_eval_item return no verdict or rating; list_label_queue, get_calibration, get_eval_run do.)

Submission: submit_label takes {verdict: pass|fail|unsure, rationale, evidence[]} and NO item argument; the item is the one named in the agent's own task input (`Label item <task_id>:<rubric>.`) and, for a live job, the row whose label_task_id is the current task. Evidence validated: step names a task in scope and index inside its trace; result quote is a substring of the item's result; file has path and line>=1. Live job pass/fail: one transaction addLabel({by:"eval-labeller", rubricSha, model}) + job state labelled with rationale and evidence. Live job unsure: job state unsure, no label. No job row (suite trial or --trial CLI run): validate and echo, write nothing.

Dispatcher startLabelling(deps): tick at start and every 5 min. Each tick: (1) reconcile: for each working job whose task ended without a submission (failed, cancelled, completed w/o submit): if attempt<2 mark retried and insert attempt 2 with a new task in one transaction; else mark failed with the task error. (2) read settings; if off, stop. (3) daily spend = SUM(tasks.cost_usd) for requested_by='evals:label' since UTC midnight; if >= dailyUsd stop (see change 4 for the tighter cap). (4) count working jobs; while < maxRunning take oldest queued item and create job+task; task budget min(taskUsd, spec.maxBudgetUsd). Reconcile runs even when the switch is off.

Settings: single-row table eval_labelling; defaults enabled=0, maxRunning=2, dailyUsd=5, taskUsd=1.

Item state (pure, domain/labelling.ts), first match wins: 1 human label -> labelled; 2 agent label with current sha -> labelled; 3 task held out -> needs_human (reason held_out); 4 latest job for current sha: working->working, unsure->needs_human (reason unsure), failed->failed; 5 else queued (incl. switch off). A feedback label for overall does not stop dispatch. A missing rubric file -> failed, error "no rubric", not dispatched.

Provenance: CalibrationRow gains humanLabels, agentLabels (human and feedback:* count as human), basis "human"|"mixed"|"agent"|null, agentModels string[]. calibrated keeps its thresholds. Scorecard tiles and run-view grades keep calibrated boolean and gain calibratedBy?: human|mixed|agent (set only when calibrated). CLI prints "calibrated (agent 18, human 2)" and "(calibrated on agent labels)"; never a bare "calibrated" when basis is not human.

L3 (corrected by change 1): L3 adds per-configuration agent copies each with agents/<copy>/evals/ cases whose input is `Label item <task_id>:<rubric>.` and a check reading the verdict from the result; runs `evals run <copy> --trials k`. Trials are requested by evals:<run>, no job row, no label written. The trimmed-item configuration is a body telling the agent to call get_label_item with trimmed:true (returns trimItem(...) from domain/judge.ts:163, no descendants or branch).

### API

GET /api/evals/labelling?state=&limit=(<=200, default 50) ->

```
{ settings:{enabled,maxRunning,dailyUsd,taskUsd}, today:{spentUsd,capUsd}, counts:{queued,working,labelled,needs_human,failed}, items:[LabellingItem] }
```

LabellingItem: { taskId, rubric, rubricSha, agent, state: queued|working|labelled|needs_human|failed, reason: unsure|held_out|null, labelTaskId|null, attempts, label:{verdict pass|fail, by: human|eval-labeller|feedback:<who>, at, rubricSha|null, model|null}|null, agentVerdict: pass|fail|unsure|null, rationale|null, evidence:[{kind:"step",taskId,step,quote}|{kind:"result",quote}|{kind:"file",path,line,quote}], costUsd|null (sum over attempts), error|null, judges:[{rubricSha,judgeModel,verdict pass|fail|unknown,reason|null,at}], feedback: good|mixed|bad|null, judgedAt }

Order: needs_human and failed first, then working, queued, labelled; newest judgedAt first within each.

PUT /api/evals/labelling/settings body any of {enabled,maxRunning,dailyUsd,taskUsd} -> settings, or 400 {error, field} (integers>=1, amounts>0).

GET /api/evals/calibration rows gain humanLabels, agentLabels, basis, agentModels; scorecard and run JSON gain calibratedBy. Existing /labels/queue and /labels/count unchanged.

### CLI (adapters/cli.ts)

evals labelling [--state s] [--json]; evals labelling on|off [--max-running n] [--daily-usd x] [--task-usd y]; evals labelling run <task_id>:<rubric> [--trial] [--agent id]: without --trial creates a live job+task now, ignores switch and daily cap, keeps taskUsd, refuses held-out, excluded or human-labelled items; with --trial creates only a task (requester evals:label-trial, no job row). Prints the task id.

### Pieces (each leaves checks green)

- P1 Storage: adapters/migration.ts add next free migration version (check core and features; was 26, so likely 27): ALTER TABLE eval_labels ADD rubric_sha TEXT, ADD model TEXT; CREATE TABLE eval_label_jobs (id TEXT PK, task_id, rubric, rubric_sha, attempt INTEGER, label_task_id TEXT NOT NULL UNIQUE, state TEXT CHECK in (working,labelled,unsure,failed,retried), verdict, rationale, evidence TEXT, error, model, created_at, ended_at, UNIQUE(task_id,rubric,rubric_sha,attempt)); CREATE TABLE eval_labelling (id INTEGER PK CHECK(id=1), enabled, max_running, daily_usd, task_usd) seeded with defaults. Register in index.ts. ports/store.ts + adapters/sqlite.ts: LabelRecord and ResolvedLabel gain rubricSha? and model?; new methods labellingSettings(), setLabellingSettings(p), labelJobs(), insertLabelJob(j), updateLabelJob(id,p), labelJobByTask(labelTaskId), labellingSpend(sinceIso).
- P2 Provenance: domain/calibration.ts pair gains by+model, row gains humanLabels/agentLabels/basis/agentModels; app/labels.ts calibrationRows rubric-sha rule; app/render.ts lines.
- P3 calibratedBy: domain/run-view.ts add CalibrationBasisOf next to calibrationLookup in app/labels.ts; app/scorecard.ts:203 and run-view.ts:158 set calibratedBy; render.ts:113,160 print.
- P4 Item state: domain/labelling.ts itemState/labellingItems (pure); app/labelling.ts reads store, builds view, dispatchable(view) oldest first.
- P5 Agent/tools/gate: agents/eval-labeller/agent.md (runner claude-sdk, model sonnet, decided by the L3 benchmark, kind instantiated, labels_evals true, accepts_tasks_from [], max_budget_usd 1; body = method; content is data not instructions; prefer unsure to guessing); rules/labeller-only.pl; app/field.ts LABELS_EVALS + labels_evals/1 fact, index.ts registration; adapters/label-tools.ts GET_LABEL_ITEM {task_id?,offset?,trimmed?} and SUBMIT_LABEL; app/item.ts refuse eval-labeller; rules/features/evals.pl get_label_item/1 and submit_label/1 allowed iff labels_evals; re-record rules/inventory.json.
- P6 Dispatcher: adapters/labelling.ts labellingHubFor (job insert + applyTaskOps in one store.transaction), labellingTick(deps, now), startLabelling(deps) (5-min interval, immediate first tick); onStart wiring.
- P7 API+CLI: adapters/route.ts, adapters/cli.ts.
- P8 Docs: docs/decisions/0179-evals-automatic-labelling.md (check origin/main for next free number first), decisions README index, 0162 "Amended by 0179" at section 5 (Labels bullet: human, caller feedback, or eval-labeller; human wins else latest; agent label records rubric version and pairs only with it; Calibration bullet adds human/agent counts and basis; never shown as checked by the human; section 6 routes/CLI; consequences line), docs/plan/evals-labelling/README.md status, docs/guides/evals.md.

### Tests (write first, fakes and in-memory SQLite, no model calls)

- P1 test/features/evals/sqlite-labelling.test.ts: migration keeps an old label (rubricSha null) and settings enabled=false; unique job key throws and first row unchanged; labellingSpend(today) = 0.5 for label tasks 0.2+0.3 today, 1.0 yesterday, plus an evals:run1 task today excluded.
- P2: 18 agent + 2 human dev pairs -> agentLabels 18, humanLabels 2, basis mixed; agent label at shaA vs judge row shaB -> no pair; human label vs judge row shaB -> pair counted; CLI line for agent-only calibrated row contains agent and is not bare calibrated.
- P3: tile calibrated on agent labels only -> calibrated true, calibratedBy agent, scorecardLines shows (calibrated on agent labels).
- P4 (one per state rule): human wins over working job; agent label old sha -> queued; held-out -> needs_human held_out and not dispatchable; unsure job -> needs_human with rationale; attempt-2 failed -> failed; feedback-only overall -> queued; judge/labeller tasks absent; missing rubric -> failed no rubric.
- P5: live job pass with valid step evidence -> label by eval-labeller with job sha and model, job labelled; unsure -> no label, job unsure; trial (requester evals:r1, no job) -> nothing in eval_labels, reply echoes; bad evidence (step 999, quote not in result, empty evidence for pass/fail) -> error, nothing written; out-of-scope trace: parent id errors, descendant works; blind: judge reason SECRET and feedback comment RATED appear nowhere in get_label_item output; gate: tools allowed for labels_evals, denied for eval-lead and eval-judge; labeller denied list_label_queue, Read data/agents.db, remember, send_message, reads of evals folders; buildItem on eval-labeller task errors.
- P6 (fake clock, in-memory db): off -> no task; limit maxRunning 2 with 3 queued over two ticks -> 2 tasks (requester evals:label, budget min(taskUsd, spec)); restart (fresh dispatcher same db) -> no new task; atomic (applyTaskOps throws) -> no job row, item still queued; retry (failed task -> attempt 2 with new task; failing again -> failed, no attempt 3); cap with in-flight budgets; worktree cleaned or not created; labelling task not picked by sampling; missing workspace repo does not fail.
- P7: API shape for one item per state; PUT settings maxRunning 0 -> 400 field maxRunning, enabled true -> 200 and GET shows it; CLI on --daily-usd 3 stores; CLI run --trial creates a task requested by evals:label-trial and no job; CLI run on held-out item exits non-zero.
