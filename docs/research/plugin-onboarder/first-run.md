# First real run of the plugin onboarder

E3 of [the plan](../../plan/plugin-onboarder/README.md), design in [ADR 0160](../../decisions/0160-plugin-onboarder-agent.md), fixes in [ADR 0161](../../decisions/0161-plugin-onboarder-first-run-fixes.md). Date 2026-12-18. The repo is a small throwaway Node URL shortener (a web service with a test command and a linter), called "the shortener repo" here.

Later rework: the single agent of this run became the onboarding team and a fixed workflow, with a proposal that names each overlap with a core agent ([ADR 0163](../../decisions/0163-workspace-scoped-reach.md), [0164](../../decisions/0164-onboarding-team.md), [0165](../../decisions/0165-onboarding-workflow.md)). The text below is the run as it happened, with the old agent name.

Sources: the run's task ids are `t_f5e7cb4d` (the onboarder run), `t_32ac7ad4` (smoke) and `t_19e6b2b7` (explain one module). The builder who wrote this note could not read them (`get_task` is denied to it), so the figures below are the ones the lead gave in the task brief. Where a per-step cost is not in the brief it says "not recorded here"; read it from the task tree.

## What ran

| Step | What happened | Cost |
|---|---|---|
| Read | `plugin_format`, `repo_commands`, `repo_outline`, `CLAUDE.md`, README | not recorded here |
| Profile | 2 scouts (of the 4 allowed): layout and entry points, test and lint commands | not recorded here |
| Size and ask | Sized small; one `ask_human`: scope, one agent, no team, evaluate now, estimate about $7.36 | not recorded here |
| Write | `scaffold_plugin`, one agent `shortlinks.dev`, rules `no_verify_skip` and `no_delegation`, `validate_plugin` clean, one commit (after two refusals, below) | not recorded here |
| Review | the human read the files and approved | none |
| Land | `land_plugin` by fast-forward, gate asked the human, approved | none |
| Register | `register_plugin`, gate asked the human, approved, `list_plugins` showed the agent | none |
| Evaluate | smoke (lint clean, 7 of 7 tests passed) and explain-the-store (`t_19e6b2b7`), both passed | $0.10 for the two |
| Total | | about $4.35 against the confirmed estimate of about $7.36 |

Asks to the human: the proposal, the file review, the land approval and the register approval, then one approval for each of the 2 evaluation tasks. The `max_budget_usd: 25` ceiling was never close.

## What the human answered

About 6 answers in this run: the proposal, the file review, the land approval, the register approval and the 2 evaluation tasks. With the most evaluation tasks the prompt allows (5), the same run would take about 9. That is more than the human wants for a plugin of one small agent, and the later ones add no information: "evaluate now" in the proposal had already said yes to the tasks, and register is the same decision as land. Target after [ADR 0161](../../decisions/0161-plugin-onboarder-first-run-fixes.md) items 5 to 7: **3**, the proposal, the file review and the land gate. Not yet run against a real repo; the next onboarding shows whether the count holds.

## Refusals

1. **`git commit` with a `Co-Authored-By: ... <email>` trailer, twice.** `bash_simple` denies `<` and `>` in a command. The prompt had led the onboarder to that form. It then found a form that passed.
2. **Not a refusal but an override:** the human answered "evaluate now", and the onboarder did not take it as given, because its prompt allowed evaluating only when a scout had run the tests green. A scout cannot (its `bash:` has no test command), so the condition could never hold.

The brief names no other refusal.

## The proposal

Good. It was short, specific to the shortener repo (its real commands, its real modules) and had no boilerplate; it was sized to what the profile found: 2 scouts, 1 agent, no team, 2 rules (`no_verify_skip` for the commit hooks, `no_delegation` because the agent has nobody to ask). It did not invent a reviewer or a team to fill the allowance of 3 agents and 1 team. The alternative considered (one agent) was the chosen one, as the repo is T0 or T1. The estimate was about 70% above the cost: $7.36 against $4.35.

## Findings and fixes

| # | Finding | Fix (ADR 0161) |
|---|---|---|
| 1 | The human's "evaluate now" was overridden; scouts cannot run `npm test`, so a green scout run never happened | The human's answer decides; scouts only read the declared commands; the plugin agent's smoke task is the verification; a pass names the "unverified" prompt line to remove (the onboarder edits it only if the human asks, as the files are landed) |
| 2 | The commit with an angle-bracket trailer was refused twice | One line without brackets in the prompt and `plugin-writing`; a gate case in `test/rule-assignments-gate.test.ts` shows it passes `bash_simple` and the bracket form does not |
| 3 | No catalogue rule excluded a path, so "keep off this folder" stayed prose for an agent that also edits root files | `edit_except(Name, Paths)`, restrict-only, same path handling as `edit_only` |
| 4 | The run leaves `agent/plugin-onboarder@task@...` and the plugin agent's task branches in the human's repo | Read from the code, not run: `pnpm cli worktrees --prune` removes the worktree and branch of an instance whose task is done, clean, not ahead of the workspace and not timed out. A landed onboarder branch qualifies, so it is pruned; an onboarding that stopped before landing keeps its branch. No cleanup added; the human should run `--prune` once against the shortener repo to confirm |
| 5 | Registering asked again right after the human approved the land of the same checkout | `register_plugin` for the checkout this task landed with an approved `land_plugin` is allowed without an ask; the land approval says it also registers |
| 6 | Each evaluation task asked, after "evaluate now" | Tasks to agents of the plugin this task registered are allowed; another plugin's agent still asks; the prompt keeps the limit of 5 |
| 7 | A refusal the agent could fix itself was a question to the human | Questions only for the proposal, the file review and the land gate; a refused command gets one corrected retry and goes in the report |

## Untested

- A T2 or T3 repo: the tier estimates ($4, $7, $11, $16) are advisory and one T0 or T1 run does not revise them. The run cost 60% of its tier estimate, which suggests T1 is high for a small repo; keep the figures until a larger repo runs.
- A team: this roster had none, so the team files, `team.md` rules and the lead's delegation path are unexercised.
- The "modify" loop: the human approved the first proposal, so changing and re-asking was not run.
- The researcher step: no `researcher` task was needed.
- Evaluation "later" (the plan asked for one run each way): only "evaluate now" ran.
- The smoke task after fix 1: the "unverified line" removal on a pass has not run for real yet.
- `worktrees --prune` against the repo of this run.
