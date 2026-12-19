# Plan: evals

Decision: [ADR 0162](../../decisions/0162-evals.md). Research: [docs/research/evals](../../research/evals/README.md). Status: accepted, not built.

Every epic is a task to a team through agentbus. The coordinating Claude session splits the work, routes it, relays the human's decisions, checks each branch (`pnpm check`, the page in a browser) and merges it. Each epic leaves `pnpm check` green. An epic gets its own ADR only if it changes a choice in ADR 0162.

## Dependencies

```
E1 ─> E2 ─> E3 ─> E4 ─> E6
 │           │          ^
 └─> E5a ────┴─> E5b ───┘
```

- E1 first: it creates the feature, the tables and the scorecard API that every other epic reads.
- E2 needs E1, E3 needs E2 and E4 needs E3. They run one after another because each one has the `dev` team's single writer, `builder`, editing `src/features/evals`.
- E5a (design) can start once E1 is merged, while E2 is being built. E5b (build) needs E3, so that runs, verdicts and labels exist to show.
- E6 needs E4 and E5b.

## E1. Evals feature and scorecards (team:dev)

- Feature `src/features/evals/{domain,app,ports,adapters}`, registered in `src/features/list.ts`, modelled on `feedback`.
- One migration, v20, with all five tables (ADR 0162 §6). Add them to the Database tab's table list.
- `domain/stats.ts`, with tests: Wilson interval, pass^k (τ-bench estimator), TPR/TNR, Cohen's kappa, paired difference with an interval.
- Profiles: load `evals/profiles/*.md`; `eval_profile:` in `agent.md` and `team.md` (frontmatter field in the feature, default `default` and `team`); write the seven profiles of ADR 0162 §3 and set `eval_profile:` on every core agent and team.
- Scorecard read model over `tasks`, `feedback`, `audit`, `task_events`, `turns`, the verifier subtasks and the task trees. It produces the universal dimensions by week, per agent and per team, excluding tasks in `eval_results`. Versions come from `git log` on the agent's or team's folder, and on the plugin repo for plugin agents.
- `GET /api/evals/scorecards?target=&since=&bucket=` and `pnpm cli evals scorecard [<target>] [--json]`, with contract types in `src/contract/`.
- Done when the scorecard for `builder`, `team:dev` and a plugin agent prints from the live database, with n and intervals.

## E2. Case suites and the runner (team:dev)

- Case file loader for `agents/<id>/evals/`, `teams/<id>/evals/` and plugin folders. It reports a bad case as a load error naming the file and field.
- Fixtures: a fresh git repo per trial, copied from `evals/fixtures/<name>/`, or `repo:` + `ref:` to replay a past task.
- The runner: one task per trial, as `requested_by: evals:<run>`, in that workspace, k trials, with a budget per case and per run. The code graders are `state`, `run` (gated `eval_check/2`, the verifier's Bash list), `files_within`, `no_denials`, `max_questions`, `max_cost_usd`, `max_turns` and `result_matches`. Results go to `eval_results`, then pass@1 and pass^k per case and run.
- `evals-holdout` folders: the runner reads them; the gate denies every agent a read of them (a `rules/lib` helper like `heldout.pl`).
- `pnpm cli evals run <target> [--suite] [--trials] | runs | show <run>`; `GET /api/evals/runs[/:id]`; agentbus tools `run_eval`, `get_eval_run` and `list_eval_runs` for outside sessions.
- Two example cases with a `small-ts` fixture, for `builder` and `reviewer` (a seeded bug).
- Done when `pnpm cli evals run builder --trials 2` runs for real (under $2) and its results show in `show`.

## E3. Judges, labels and calibration (team:dev)

- Rubric files in `evals/rubrics/`, versioned by their git blob sha. Write the first four: `covers-request`, `sourced-claims`, `delegated-right`, `overall`.
- The agent `eval-judge`: native, on a non-Anthropic chain in `config/models.json`, falling back to sonnet. It has one tool, `get_eval_item`, and returns the verdict JSON.
- A judge grader in the runner, plus a weekly sample of real tasks (rated tasks, and up to 5 per target per week), with the verdict cache.
- Labels: `POST /api/evals/labels` and `pnpm cli evals label`. Feedback counts as an `overall` label. The split comes from a hash of the task id.
- Calibration per rubric version and judge model (TPR, TNR, kappa, n), the uncalibrated flag, and `GET /api/evals/calibration`.
- Done when a judged run shows verdicts and the calibration endpoint reports n and the flag.

## E4. The evals team (team:dev, with the `add-agent` guide)

- Agents `eval-lead`, `eval-designer` and `eval-auditor` (with SOUL.md, skills and rules), plus `eval-judge` from E3, and `teams/evals/team.md`.
- Feature tools: `record_finding`, `list_findings`, `conclude_run` and `propose_change` (asks the human every time; on approval it creates the task to the owning lead and records it), plus `get_eval_item`. Gate rules in `rules/features/evals.pl`, `feature_order`, `trace_steps` and `inventory.json`. The golden test is re-recorded for the new agents only.
- `eval-designer` writes only eval paths (`edit_except`) and never reads `evals-holdout`.
- Workflow `workflows/eval-review/` (ADR 0108): scorecards, weakest dimensions, error analysis on about 30 tasks, findings, cases, runs, conclusions, then one human question per review that covers the proposals and the case changes. It ends with the re-run after a change lands.
- The team's own profile `evaluator` and its self-measures (ADR 0162 §7).
- Guides: `docs/guides/evals.md`, and the evals team in `docs/guides/teams.md`.
- Done when `pnpm cli teams` shows `evals`, and a dry `eval-review` on the sandbox database reaches the human question.

## E5a. Page design (team:ui)

- Brief: ADR 0162 §8, the E1 API and the shapes of runs, calibration and proposals from ADR 0162 §6.
- `ux-evaluator` checks how the agent drawer and the Metrics view look today. `ui-designer` writes `DESIGN.md` and a mockup covering the drawer tabs with Evals, the general Evals tab in the main navigation (system overview, agents and teams table, trends, Pareto, failure taxonomy, runs, run detail, label queue, proposals, review and audit reports), empty states, and the uncalibrated marking. It follows the `dataviz` skill.
- The human approves the design (the `ui` team's one question).

## E5b. Page build (team:ui, building through `builder`)

- Build the approved design. `scripts/seed-evals.ts` adds scorecards, two runs, labels, findings and proposals to `pnpm sandbox:demo`.
- `ux-evaluator` checks the branch. The session then checks it in a browser too (CLAUDE.md, "Checking the page").

## E6. First real review (team:evals)

- `eval-review` runs on the live database. Error analysis on about 30 real tasks of the dev team and the researcher produces the first failure taxonomy and the first 2–3 regression cases per agent, taken from real tasks.
- The human labels about 40 items for `overall` and `covers-request`, and the first calibration is reported.
- First proposals go through the human's one question. One of them is carried through to a confirmed or refuted outcome.
- Write `docs/research/evals/first-run.md` (cost, what held, what broke), and an ADR for its fixes.

## Budget

E1–E4: about $5–10 each through `team:dev`. E5: about $5–8 through `team:ui`. E6: suites capped at $5 per run, and the review itself about $10. Total about $45–60.

## Human questions

1. This plan.
2. The page design (E5a).
3. Labels for calibration (E6).
4. One proposal list per review.

The leads are told that a spec inside ADR 0162 is already approved, so they ask again only when a spec departs from it.
