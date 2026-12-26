# Spec: a bug-hunt team and workflow for any repository

This is the plan as designed. Building and reviewing it changed details, such as the `Continue` form, the budgets and the size of an area: `workflows/bug-hunt/` and [ADR 0199](../../decisions/0199-bug-hunt-team.md) hold what applies.

## Goal
A task to `team:bughunt` with a repo path, a scope and a budget returns a validated, ranked bug list. If asked, it also returns a local branch with the picked bugs fixed, reviewed and checked. The target's checkout is never edited.

## Non-goals
- No change to the gate, store, page or limits.
- No push, PR or merge into the target's branches.
- No features, style or coverage work, and no fixes that contradict an accepted decision.
- No hunting in a folder that is not a git repo with at least one commit.

## Design
**Tier:** T2 (ADRs, layer test, linters). This is markdown, frontmatter and declared library rules only. It copies `agents/eval-lead`, `agents/onboarding-lead`, `teams/evals` and `workflows/onboard-repo`.

### 1. Agents: two new, six reused

| | `bughunt-lead` | `bug-crawler` |
|---|---|---|
| Why new | `lead` runs one change and cannot write files (`agents/lead/rules/flow.pl:7`). A hunt needs a ledger, ranking and packaging. | `reviewer` reviews a diff, returns at most 8 findings and cannot write a file (`agents/reviewer/agent.md:47,59`). A crawl covers an area and leaves a file. |
| Model, effort | sonnet, high | opus, high |
| Runner, kind | `claude-sdk`, instantiated | same |
| `max_budget_usd` | 50 (hard ceiling per task) | 4 |
| `max_concurrent_tasks` | 1 | 3 |
| Tasks from | `human`, `external:*` | `bughunt-lead` |
| Workspaces | `.` and `~` | same |
| Bash | `ls`, `git status`, `git log`, `git diff`, `git show`, `git rev-parse`, `git merge --no-edit`, `git merge --abort` | `ls`, `git status/log/diff/show/grep/blame/rev-parse`, `git checkout --detach`, and the reviewer's install and test commands |
| Rules | `edit_only(bughunt_only, ['/bughunt'])`, `delegate_team_or(bughunt_agents, [scout, verifier, debugger, builder, reviewer, 'ux-evaluator'])`, `no_verify_skip` | `edit_only(bughunt_only, ['/bughunt'])`, `no_delegation` |
| Skills | `shared:reporting-behaviour` | the same, plus its own `crawl-method` |
| Own tools | `repo_outline`, `repo_commands` (copy `agents/onboarding-lead/agent.ts`) | same |

Both have `web: false`, `can_message: []` and a `SOUL.md`.

**Who does the rest**
- `scout` maps the areas.
- `verifier` checks the test rig, judges minor and page findings, checks repairs and runs the final checks.
- `debugger` proves a bug with a failing test and does not fix it.
- `builder` does every fix and repair, because it can continue a branch (`agents/builder/agent.md:73`).
- `reviewer` reviews each package.
- `ux-evaluator` does all browser work.

### 2. Workflow `workflows/bug-hunt/`
It is a `sequence`. A verification loop has one maker and one artifact. An adaptive plan adds a planner to steps that never change.

| Step | Who | Output and limits |
|---|---|---|
| 1 `scope` (gate: human) | lead | Scope, depth, budget, find only or fix, whether the repo is public, and any running URL or logs. Records the base sha. Asks only for what the task leaves out. |
| 2 `map` | `scout`, `verifier` | At most 8 areas of about 15 minutes each, the UI and how it starts, the commands, and the documents that hold decisions. The verifier installs, runs the tests once and times them. The lead maps a tiny repo itself. |
| 3 `crawl` | `bug-crawler`, `ux-evaluator` | Round 1: one task per area. Round 2: at most 3 tasks, built from the "not reached" lists. Never a third. |
| 4 `validate` | `debugger`, `verifier`, `ux-evaluator` | At most 5 tasks. The lead merges duplicates by root cause first. |
| 5 `rank` (gate: human) | lead | `bugs.md`. Find only ends here. Otherwise the lead asks for the pick. |
| 6 `fix` | `builder` | At most 4 packages of 3 or 4 bugs that share files. Failing test first, one commit per bug. |
| 7 `review` | `reviewer`, `builder`, `verifier` | One review, one repair, one check of the repair. |
| 8 `finish` | lead, `verifier`, `ux-evaluator` | Merge, final checks, browser check of UI fixes, `report.md`. |

- **Round 2** is skipped only when round 1 found nothing major and no named situation is left untried.
- **Crawl situations** in every brief:
  - server down, refused or slow; large data
  - keyboard only; double click; reload
  - several tabs; restart in the middle; two users or runs at once
- **Validation method:**
  - Look for a cheap deterministic check first (a command, query or dry run).
  - Critical and major code findings go to `debugger`, up to 4 per task.
  - Minor and page findings go to `verifier`, up to 10 per task.
  - A critical page finding goes to a second `ux-evaluator` task of kind `feedback`.
  - The validator gets the claim and trigger, never the crawler's reasoning. It is also asked for the wider class.
- **Fix and review briefs** quote the original finding in full, with every trigger. They name only commands that the receiving agent's gate allows.
- **Packages:** those that share no files run two at a time from the base sha. Those that share files run in order, each from the integration branch. The lead assigns decision-record numbers. Recordings and docs of a big change are their own package.
- **Integration branch:** this is the lead's own worktree branch. The lead runs `git merge --no-edit <package branch>`. On a conflict it runs `git merge --abort`, and `builder` redoes that package on top of the integration branch.
- **Moved checkout:** if the human commits during the hunt and `--ff-only` is refused, `builder` runs `git switch -c <new name> <sha>`.
- **Proof tests:** `builder` copies the test it needs with `git show <proof branch>:<file>`. Proof branches are never merged, so tests of unpicked bugs stay out.

**When things go wrong** (`protocols/trouble.md`)

| Event | What the lead does |
|---|---|
| Task timed out twice or "failed" | Reads its commits (`git log <base>..<branch>`) or its findings file first. Complete: sends it on to review. Partial: sends only the missing bugs, once. Nothing: one retry with half the scope, then "not covered". |
| Finding does not reproduce | Marks it `not reproduced` with what was tried. It is listed, not ranked and not fixed. If `builder` cannot reproduce a picked bug, it returns it unfixed. |
| Repair fails its check | Parks the package. It is not merged, its bugs stay open, and the report names the branch and a different approach. No third attempt. |
| Finding contradicts a decision | Marks it `accepted by <decision>` and lists it for the human. |
| Final check fails | One `builder` task on the integration branch. A test that fails twice in full runs is read as a possible race, not rerun again. |
| 20 subtasks, or 85% of the agreed budget | Starts nothing new, writes the report and ends with the exact text of the follow-up task. |

The cap of 20 exists because a thread stops at 30 turns (`rules/core/limits.pl:8`) and every subtask result is a turn.

### 3. Run folder and formats
**Location:** `bughunt/<task id>/` in the writer's own worktree under this server's `data/worktrees/`.
- The target's checkout stays clean.
- Every agent can read it, because the gate allows reads outside the worktree (`rules/features/tools.pl:46`) and denies only edits there (`:48`). Agents therefore pass absolute paths.
- I chose `bughunt/` over `runs/` because `worktrees --prune` treats git-ignored files as clean (`src/adapters/claude/instances.ts:67`), and many repos ignore `runs/`.

**Writers:** `bughunt-lead` writes the four files below. `bug-crawler` writes `findings.md`, adding each finding as it is found. `ux-evaluator` writes its own `runs/<id>/UX-REPORT.md`. `reviewer`, `verifier` and `debugger` answer in their result, and the lead copies the verdict lines.

- `run.md`: phase, base sha, scope, budget and cost, and one row per subtask (step, task id, agent, state, path or branch). Updated before each new `create_task`.
- `map.md`: the areas, the rig and the decision documents.
- `bugs.md`: the ranked list.
- `report.md`: the result.

**Finding**
```
### <task id>-<n> <title>
Area: | Severity guess: critical|major|minor | Confidence: 0-100 | Security: yes|no
Place: path:line
Trigger: exact steps or input
Happens:
Should happen: and why (doc, decision, or plain sense)
Cheapest proof: command, query or test
```
The file ends with `## Not reached`: areas, paths and situations.

**Verdict:** one line per finding. These lines count, not an overall pass or fail:
`<id>: confirmed | not reproduced | accepted by <decision> | duplicate of <id> — severity — proof (test and branch, or command) — wider class or none`

**`bugs.md`:** first line `Critical: n, major: n, minor: n`. Then one block per root cause: `B-01`, severity, status (`open`, `picked`, `fixed`, `parked`, `returned`), the full original finding, merged ids, verdict and package.

**Severity**
- **Critical:** in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- **Major:** a wrong result or a block, with a workaround or in a less common case.
- **Minor:** the rest.

**Resume**
- After a server restart the task's queued messages continue. The lead rereads `run.md` and `list_tasks`.
- A new task says `Continue <path of the old run folder>, fix: B-01, B-04`. The lead copies the old files into its own folder, because it cannot write to the old one.

### 4. Human stops
1. Scope and budget, skipped when the task gives both.
2. The pick, skipped when the task says what to fix, such as "fix all critical and major". The default offer is critical and major, plus minors in the same files.

Merging is not a question. The report names the branch and the commands, and the human merges. In this repo, `ops` can ship it.

### 5. Slots and budgets
The lead keeps at most 3 subtasks open, so one of the server's 4 turns stays free. The final check runs alone. Depth used is 2 of 3.

| Size | Areas | Find | Fix |
|---|---|---|---|
| Small | 1–3 | $15 | $15 (2 packages) |
| Medium | 4–6 | $30 | $24 (3 packages) |
| Large | 7–8 | $45 | $30 (4 packages) |

- **Basis from today:** about $3 per crawl task ($21 for 7), $5.50 for all second opinions, and about $6.50 per package (fix, review, repair).
- **Enforcement:** the lead follows these amounts. The gate enforces only the $50 ceiling, because `create_task` has no budget field.
- **Large hunts** take a second task for the fixes. More than 8 areas means a second hunt; the report lists what was left out.

### 6. Privacy and secrets
- A repo counts as public unless the task says it is private.
- Unfixed security findings stay in the run folder and the task result. They never go into commits, issues, PRs, decision records or notes saved with `remember`.
- Commit messages state the new rule, not the hole.
- No agent opens `.env` files, keys, tokens or credential stores. Proofs use made-up files. Logs are read only when the task names them, and values that look like secrets are not copied.

### 7. Unusual repos

| Case | Behaviour |
|---|---|
| Other language | Tests run for Node, Python, Go, Cargo and `make test`. Otherwise findings are `confirmed` by reading, the report says so, and the task ends as find only. |
| No tests | Proofs use the language's default runner. |
| No UI, no docs | No browser task. "Should happen" rests on plain sense, with lower confidence. |
| UI | Started with `npm run dev` or `npm start`, or the task gives a URL. Otherwise read as source and listed as "not opened". |
| Dirty checkout | Worktrees start from the last commit. The report names the sha and says uncommitted work was not covered. |
| No remote | Nothing needs one. |
| Slow checks | A command that ran over 8 minutes in the rig check is split by folder. If it cannot be split, the report gives it to the human as "not run". |

### Decision record
Create `docs/decisions/0199-bug-hunt-team.md` and its index line. Check that the number is still free.
- **Status:** proposed.
- **Context:** the hunt of 2026-12-26 worked, but was led by hand.
- **Decision:** one lead and one crawler, existing agents for the rest, a sequence workflow, and run files in each writer's worktree.
- **Rejected:**
  - A shared run folder: `edit_in_workspace/2` is firm, so it needs a core gate change.
  - A separate validator agent: `debugger` and `verifier` did this today.
  - Extending `reviewer`: it would mix two jobs.
- **Consequences:** a continued run copies its files, budgets below the ceiling are advisory, and a hunt leaves worktrees to prune.

## Changes and build steps
Each step is one builder task and leaves `pnpm check` green.

**Step 1. Agents and team**
1. `agents/bughunt-lead/` (`agent.md`, `SOUL.md`, `agent.ts`, `rules/lead.pl`).
2. `agents/bug-crawler/` (the same files, with `rules/crawl-only.pl` and `skills/crawl-method/SKILL.md`: situations, finding format, what is not a bug).
3. `teams/bughunt/team.md`, without `workflows:` yet.
4. Tests, re-recorded goldens, and this spec at `docs/plan/bug-hunt/spec.md`.

**Step 2. Workflow**
1. `workflows/bug-hunt/WORKFLOW.md` and the 8 step files.
2. `templates/task-input.md`, `templates/run-files.md` (the formats above) and `protocols/trouble.md`.
3. `workflows: [bug-hunt]` in `team.md`, and the lead's prompt naming it.
4. `test/bug-hunt-workflow.test.ts`.

**Step 3. UI start commands and docs**
1. In `agents/ux-evaluator/agent.md`, add two `devserver` commands: `dev: "npm run dev -- --port {port}"` and `start: "npm start"` (`PORT` is already set). Add one prompt line on when to use them.
2. ADR 0199 and its index line.
3. `docs/guides/teams.md`, `docs/guides/workflows.md` and a short paragraph in `CLAUDE.md`.

**Step 4. Evals**
1. Fixture `evals/fixtures/planted-bugs/`: a small TypeScript package with no dependencies and green tests. It has three planted bugs (one that loses data, one wrong result, one minor) and one odd behaviour that its README accepts as a decision.
2. `teams/bughunt/evals/regression/planted-bugs.md`: find only, `trials: 1`, `budget_usd: 8`. One `result_matches` check per planted bug, plus `no_denials` and `max_questions: 0`.
3. `teams/bughunt/evals/regression/clean-control.md`: the same settings on `fixture:mini-service`. It must match `Critical: 0, major: 0`. Minors are allowed, because `mean ""` really does print 0 there.
4. One line in `docs/guides/evals.md`.

After step 4, run both cases, then one real find-only hunt on a small repo that is not ours, before any fix run.

## Tests (write first)
Prior art: `test/agents-folder.test.ts:173`, `test/onboard-repo-workflow.test.ts`, `test/onboarding-lead-gate.test.ts`.

1. Given the agents folder, when teams load, then `bughunt` has lead `bughunt-lead` and member `bug-crawler`.
2. Given `bughunt-lead`, when it edits `bughunt/x/run.md`, then allow. When it edits `src/a.ts`, then deny.
3. Given `bughunt-lead`, when it creates a task for each of the six reused agents or `bug-crawler`, then allow. For `ops`, deny.
4. Given `bughunt-lead`, when it runs `git merge --no-edit agent/x`, then allow. With `--no-verify`, or for `git push`, deny.
5. Given `bug-crawler`, when it edits outside `bughunt/` or creates a task, then deny. When it reads a file in another worktree, then allow.
6. Given the workflow, when it loads, then it is a sequence of the 8 steps in order, with human gates on `scope` and `rank` only, and both team members can read it.
7. Given the workflow text, then it holds the four verdict words, the cap of 20 subtasks and the rule of no third round.
8. Given `ux-evaluator`, when it loads, then `ui`, `dev` and `start` are its commands.
9. Given the eval cases, when they load, then both parse, and the fixture's own tests pass.

Run with `pnpm vitest run <file>`. Re-record with `pnpm golden:record test/rules-golden.test.ts` and the same for `test/features/definitions-golden.test.ts`. The diff may add only the new agents and team, plus `ux-evaluator`'s commands in step 3.

## Done when
- `pnpm check` passes after every step.
- `pnpm cli teams` and `pnpm cli workflows` list the new entries without errors.
- Both eval cases pass once.
- The real find-only hunt leaves the target's `git status` unchanged and gives a readable `bugs.md`.

## Risks and open questions
**Risks**
- The $50 ceiling is the only enforced budget on the lead's task.
- Ranking on sonnet is untested. If the first hunt ranks badly, move the lead to opus before changing the workflow.
- Hunting runs the target's own install scripts and tests on this machine, so hunt only repos you trust.
- The fix half has no eval yet. The first real fix run is its test.

**For the human** (the build can start on the recommendations)
1. Is a $50 ceiling per task acceptable? Recommended: yes, since a large hunt needs about $45.
2. May the first real hunt use another repo of yours? Recommended: a small one, find only, $15.
3. Should `builder`, `debugger` and `verifier` get test commands for more languages, such as Gradle or .NET? Recommended: not until a hunt needs one.
