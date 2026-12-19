# Spec: E4, the evals team (ADR 0162 §6–7)

## Goal
`team:evals` exists: `eval-lead`, `eval-designer`, `eval-auditor` and `eval-judge` run the `eval-review` workflow through gated feature tools. The review ends in one human approval covering every proposal and case change. Once approved, each proposal becomes a task to its owning lead and is recorded. After the change lands, a re-run marks it confirmed or refuted.

## Non-goals
- `eval-judge`'s runner, model, tool and rules stay as they are. Only `accepts_tasks_from` gains `eval-lead`, and the judge joins the team.
- No migration. `eval_findings`, `eval_proposals` and `eval_runs.conclusions` already exist (v20, `src/features/evals/adapters/migration.ts:53-78`).
- No new HTTP routes, so `store-golden.json` does not change.
- No page work, no reports or triggers (E7), no first real review (E6).
- No existing gate decision changes. `feature_order` already lists `evals` (`rules/core/gate.pl:296-297`), so it needs no edit.

## Design
Tier T2: hexagonal feature modules, layered gate rules with goldens and an inventory. The change copies existing code and adds no new structure.

- **One core-only frontmatter field, `runs_evals: lead | designer | auditor`.** It becomes the fact `runs_evals(Agent, Role)`. It copies `judges_evals` (`src/features/evals/app/field.ts`, `factNames`) and `handles_feedback`. The tools are offered to agents with the field. The gate decides by role, so per-agent `rules/` files only need catalogue `uses(...)` lines.
- **Tools.** They copy `FEEDBACK_TOOLS` (`src/features/feedback/app/tools.ts:143`) for parsing, `term` and `prepare`, and `GET_EVAL_ITEM` (`src/features/evals/adapters/item-tool.ts`) for the shape. Each tool's gate term and decision:

  | Tool | Term | Decision |
  | --- | --- | --- |
  | `record_finding {task_id, target, label, note?}` | `record_finding(Target)` | allow for role `designer` or `lead` |
  | `list_findings {target?, label?, since?, limit?}` | `eval_read(findings)` | allow for any role |
  | `get_scorecard`, `list_eval_runs`, `get_eval_run`, `get_calibration`, `get_self_measures` | `eval_read(Op)` | allow for any role; they reuse the functions behind the CLI subcommands (`adapters/cli.ts:67-79`) |
  | `run_eval {target, suite?, trials?}` | `run_eval(Target, Suite)` | allow for `lead` only |
  | `conclude_run {run_id, conclusions, proposal_id?, outcome?: confirmed|refuted}` | `conclude_run(Run)` | allow for `lead` only. It writes `eval_runs.conclusions`. With `proposal_id` it also sets `after_run`, `status = outcome` and the outcome text. |
  | `propose_change {proposals: [{target, change, findings[], evidence_runs[]}], case_changes}` | `propose_change(LeadsJson, Hash)` | `ask` for `lead`, deny otherwise; details below |

- **`propose_change` is one batched call, so a review asks exactly one question.**
  - `prepare` resolves each proposal's owning lead: the target's team lead, the lead of `team:<id>`, or `ops` for an agent in no team.
  - The term carries the sorted lead list and a hash of the payload, so a grant covers exactly that list (like `amend_memory`, `rules/features/feedback.pl:9`).
  - The `ask` goes through the existing approval machinery. Its text lists every proposal with its evidence, then the designer's case changes (branch and files).
  - `execute` runs only after the grant. For each proposal it records an `eval_proposals` row with status `approved`, `before_run` = the first evidence run and `task_id`. It then creates the task with a `ctx.taskOps` `create` op, copying `executeTask` (`src/features/tasks/app/execute.ts:30-50`).
  - A denied call writes nothing. The lead may call again with fewer items.
  - The gate also checks each lead: `owning_lead(Target, L)` from `team_member/2` and `team_lead/2`, else `ops`.
- **`run_eval` from a turn.** `ChainContext` has no `TaskServiceDeps`, and `evalsService(deps)` (`adapters/service.ts:53`) needs them. So the feature's `onStart` stores a run starter in a holder in `adapters/run-tool.ts`. `execute` calls it and returns the run id at once, as `pnpm cli evals run` does. Without a starter it returns an error string.
- **Self-measures (ADR 0162 §7)** are a pure function in `domain/self-measures.ts`, read through `app/self-measures.ts`. They return:
  - share of proposals confirmed, as confirmed / (confirmed + refuted) with a Wilson interval;
  - judge agreement with the human's labels: kappa and n, from the existing calibration;
  - findings that became cases (the finding's task id appears as a case's `source:`);
  - eval spend per ISO week, from `eval_runs.cost_usd`. Never sum `tasks.cost_usd` over a tree, because it rolls up to ancestors.

  They surface in `get_self_measures` and `pnpm cli evals self [--since] [--json]`.
- **Held-out cases.** They already sit outside the checkout (ADR 0167), and `eval_holdout/1` is an invariant deny for every agent (`rules/features/tools.pl:20-31`). `eval-designer` adds an edit rule limiting writes to `/evals`, `/agents/*/evals` and `/teams/*/evals`. Use `edit_except` as requested if it can express that; otherwise `edit_only(eval_paths, [...])`, as `agents/onboarding-lead/rules/onboard-only.pl:7` does.

## Changes (5 pieces, each one builder run, each leaves checks green)

### Piece 1: store and tools
No gate rules yet, so the new tools are denied by default until piece 2.
- `src/features/evals/ports/store.ts` and `adapters/sqlite.ts` add: `addFinding`, `findings({target?, label?, since?, limit?})`; `addProposal`, `getProposal`, `setProposalOutcome`, `listProposals`; `setConclusions(runId, text)`, `runCosts(since)`.
- `app/field.ts`: the `RUNS_EVALS` field and the `runs_evals/2` fact.
- `app/findings.ts`: `record_finding`, `list_findings` and `conclude_run`, as pure functions over the store.
- `app/proposals.ts`: `owningLead`, the payload parser, the term, and the `execute` that records rows and returns task ops.
- `domain/self-measures.ts` and `app/self-measures.ts`.
- `adapters/team-tools.ts`: `EVALS_TEAM_TOOLS`.
- `adapters/run-tool.ts`: `RUN_EVAL` and the starter holder.
- `adapters/cli.ts`: the `self` subcommand.
- `index.ts`: the new tools and field, `factNames: ["judges_evals", "runs_evals"]`, and `onStart` sets the starter.

### Piece 2: gate rules, trace steps, inventory
- `rules/features/evals.pl`: clauses for `record_finding/1`, `eval_read/1`, `run_eval/2`, `conclude_run/1` and `propose_change/2`, plus `owning_lead/2` and `eval_role/2`.
- `rules/core/gate.pl`: declare `runs_evals/2` dynamic, next to `judges_evals/1`.
- `rules/core/trace_steps.pl`, after line 92: `va/1` clauses for those five terms (`eval_read` ops: findings, scorecard, runs, run, calibration, self).
- `rules/inventory.json` re-record; `test/gate.cases.ts` cases.

### Piece 3: agents, team, profile
- agents eval-lead (claude-sdk, sonnet, runs_evals: lead, eval_profile: evaluator, workflows [eval-review], no edits, max_budget_usd 10; skills proposal-writing, error-analysis-review; rules/lead.pl), eval-designer (runs_evals: designer, evaluator profile, own worktree; skills failure-taxonomy with 14 MAST seed labels, case-writing; rules/eval-paths.pl), eval-auditor (runs_evals: auditor, eval_profile: checker, read-only; skill eval-audit). eval-judge/agent.md: only accepts_tasks_from ["eval-lead"] and team membership. teams/evals/team.md. evals/profiles/evaluator.md (scorecard success, policy, efficiency; dimensions proposals-confirmed, judge-agreement, findings-to-cases, eval-spend-week). evals/profiles/lead.md:11 drop "(and eval-lead later)".

### Piece 4: workflow, schedule, dry-run test
- workflows/eval-review/ WORKFLOW.md + 9 step files (scorecards, weakest, error-analysis, findings, cases, runs, conclusions, propose [gate: human], confirm) + templates/task-input.md; agents/eval-lead/events.json weekly schedule; test/features/evals/eval-review-dry.test.ts.

### Piece 5: docs
- docs/guides/evals.md "Evals team" section; docs/guides/teams.md; CLAUDE.md:82; docs/plan/evals/README.md:3; adding-an-agent.md if it lists core-only fields.

## Tests for piece 1 (write first; `pnpm vitest run test/features/evals`)
- `findings-store.test.ts`: findings come back newest first and honour `label` and `limit`; `setConclusions` shows in `getRun`.
- `proposals.test.ts`: `owningLead` gives builder -> `lead`, `team:dev` -> `lead`, researcher -> `ops`. A two-item `execute` gives 2 `approved` rows and 2 task ops to the right leads. A bad payload is an error.
- `conclude.test.ts`: `outcome: refuted` sets the status and `after_run`, and the run gets its conclusions.
- `self-measures.test.ts`: 3 confirmed and 1 refuted give 0.75 with a Wilson interval; spend is per ISO week; kappa and n pass through.
- `team-tools.test.ts`: tools are offered only with `runs_evals`; the term shapes match Design.
(Piece 2 tests in gate.cases.ts later; piece 4 dry test later.)

## Goldens
rules-golden: new agent rows only (caller re-records). inventory.json: new rules only. definitions-golden: re-record for new agents/team/workflow/profile. store-golden, approvals-golden, workflows-golden: unchanged; a change there is a bug.

## Risks
run_eval holder via onStart (fine); all-or-nothing approval; owning lead = target's team lead else ops.
