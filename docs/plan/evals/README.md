# Plan: evals

Decision: [ADR 0162](../../decisions/0162-evals.md). Research: [docs/research/evals](../../research/evals/README.md). Status: accepted. E1 to E5 are built; E6 ran ([first run](../../research/evals/first-run.md)), with the human's first calibration labels and the [ADR 0168](../../decisions/0168-evals-first-review-fixes.md) fixes pending; E7 is built (human, outside, agent and daily-check triggers, the `eval-investigate` workflow, agent ratings; no page UI yet), see [ADR 0171](../../decisions/0171-evals-reports-and-investigations.md).

Every epic is a task to a team through agentbus. The coordinating Claude session splits the work, routes it, relays the human's decisions, checks each branch (`pnpm check`, the page in a browser) and merges it. Each epic leaves `pnpm check` green. An epic gets its own ADR only if it changes a choice in ADR 0162.

## Dependencies

```
E1 ─> E2 ─> E3 ─> E4 ─> E6 ─> E7
 │           │          ^
 └─> E5a ────┴─> E5b ───┘
```

- E1 first: it creates the feature, the tables and the scorecard API that every other epic reads.
- E2 needs E1, E3 needs E2 and E4 needs E3. They run one after another because each one has the `dev` team's single writer, `builder`, editing `src/features/evals`.
- E5a (design) can start once E1 is merged, while E2 is being built. E5b (build) needs E3, so that runs, verdicts and labels exist to show.
- E6 needs E4 and E5b. E7 needs E6, so that the first real review has set up the failure taxonomy and cases that investigations reuse.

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

Status: done. Spec: [E3-spec.md](E3-spec.md); guide: [docs/guides/evals.md](../../guides/evals.md). Open item 3 of E2 (a run whose process died stays `running`) is resolved: such a run becomes `interrupted` when the server starts.

- Rubric files in `evals/rubrics/`, versioned by their git blob sha. Write the first four: `covers-request`, `sourced-claims`, `delegated-right`, `overall`.
- The agent `eval-judge`: native, on a non-Anthropic chain in `config/models.json`, falling back to sonnet. It has one tool, `get_eval_item`, and returns the verdict JSON.
- A judge grader in the runner, plus a weekly sample of real tasks (rated tasks, and up to 5 per target per week), with the verdict cache.
- Labels: `POST /api/evals/labels` and `pnpm cli evals label`. Feedback counts as an `overall` label. The split comes from a hash of the task id.
- Calibration per rubric version and judge model (TPR, TNR, kappa, n), the uncalibrated flag, and `GET /api/evals/calibration`.
- Done when a judged run shows verdicts and the calibration endpoint reports n and the flag.

## E4. The evals team (team:dev, with the `add-agent` guide)

Status: done. Spec: [E4-spec.md](E4-spec.md); guide: [docs/guides/evals.md](../../guides/evals.md#evals-team). The designer's edit rule is `edit_only`-style (`agents/eval-designer/rules/eval-paths.pl`), because the per-id folders need a match no wildcard gives.

- Agents `eval-lead`, `eval-designer` and `eval-auditor` (with SOUL.md, skills and rules), plus `eval-judge` from E3, and `teams/evals/team.md`.
- Feature tools: `record_finding`, `list_findings`, `conclude_run` and `propose_change` (asks the human every time; on approval it creates the task to the owning lead and records it), plus `get_eval_item`. Gate rules in `rules/features/evals.pl`, `feature_order`, `trace_steps` and `inventory.json`. The golden test is re-recorded for the new agents only.
- `eval-designer` writes only eval paths (a custom `restrict` in `agents/eval-designer/rules/eval-paths.pl`) and never reads `evals-holdout`.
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

## E7. Triggers and investigations (team:dev, then team:evals)

The weekly review is not enough on its own. An eval should also start when someone sees something wrong: the human, a caller, or another agent. Every report then goes through one standard, short investigation. E7 writes its own ADR, amending ADR 0162.

**Triggers.** Each trigger becomes a **report**: target, the tasks that show it, a kind (`bug`, `bad-decision`, `suspicious`, `regression`, `other`), what was expected and who reported it. Reports go to one inbox that the evals team reads.
- **Human.** On the page, a "Report behaviour" action on a task, an agent or a team. In the CLI, `pnpm cli evals report <target> [--task <id>] --kind <k> "<what looked wrong>"`.
- **Outside sessions.** An agentbus tool `report_behaviour` on `/mcp/external`, next to `give_feedback`. The server instructions and the `orchestrate` skill say when to use it.
- **Agents.** A tool `report_behaviour` offered to every agent (gated, allowed by default, rate-limited per task). A shared skill, attached to every agent and read in its finish step, says when to use it. Examples:
  - a subtask's result contradicts its own evidence;
  - a peer ignored the spec or the role;
  - steps repeat, or the agent was handed a wrong tool or path;
  - gate denials repeat on the same thing;
  - a result claims checks it did not run;
  - something looks unsafe.

  An agent may also rate its subtasks with `give_feedback` (the deferred item of ADR 0126), with `source: agent`.
- **Automatic signals,** computed when the scorecards are read and checked once a day:
  - a dimension falls below the lower bound of its previous 4 weeks;
  - a regression case that passed starts failing;
  - a target gets 2 or more `bad` ratings in a week;
  - a task fails twice on timeout, or stalls.

  These open a report with the reporter `system`.
- **Noise control.** A report on a target with an open investigation joins it instead of opening a new one. Low-severity reports wait for the weekly review. Only `bug`, `bad-decision` and `regression` reports, or two or more reports on the same target in a week, start an investigation at once.

**Workflow `workflows/eval-investigate/`** (ADR 0108), run by `eval-lead` with a budget of about $3:
1. **Intake.** Read the report and the tasks it cites. Restate what was expected and what happened.
2. **Classify.** `eval-designer` gives the cited tasks and the target's last 10 tasks failure labels from the taxonomy (`record_finding`).
3. **Measure.** Read the target's scorecard. Run its regression suite (k = 3). Judge the cited tasks with the rubric that fits the kind.
4. **Verdict.** One of:
   - `confirmed`, with a severity;
   - `not reproduced`;
   - `one-off`, recorded but no change;
   - `not an agent problem`, handed to `debugger` or `ops` as a task.
5. **Act on a confirmed verdict.** The cited task becomes a capability case (`source:` the task id). The proposal goes to the human: one question, the same as in the weekly review. Once approved, it goes to the owning lead, and the target's re-run marks the proposal confirmed or refuted.
6. **Close.** The reporter gets the verdict, through a task result for agents and outside callers or a notice for the human. The report and its verdict show on the page under Reports and in the agent's Evals tab.

**Build:**
- A `reports` part of the `evals` feature: a table or a kind on `eval_findings`, whichever is smaller, chosen in the spec.
- The tools and the CLI.
- The shared skill and a line in every agent's finish step.
- The daily signal check.
- The workflow.
- A "Report behaviour" action and the report list on the page (team:ui, small).

**Done when** each kind of trigger (human, outside session, agent, automatic) opens a report on the sandbox database, and one real report is investigated end to end with its verdict shown on the page.

## Budget

E1–E4: about $5–10 each through `team:dev`. E5: about $5–8 through `team:ui`. E6: suites capped at $5 per run, and the review itself about $10. E7: about $8 to build, and about $3 per investigation. Total about $55–70.

## Human questions

1. This plan.
2. The page design (E5a).
3. Labels for calibration (E6).
4. One proposal list per review, and one per confirmed investigation (E7).

The leads are told that a spec inside ADR 0162 is already approved, so they ask again only when a spec departs from it.
