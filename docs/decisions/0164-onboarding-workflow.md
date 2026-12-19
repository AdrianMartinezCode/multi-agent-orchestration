# 0164. The onboard-repo workflow and what the proposal shows

- Status: accepted. Completes [0163](0163-onboarding-team.md) (the workflow it named as the next step) and changes the content of question 1 of [0161](0161-plugin-onboarder-first-run-fixes.md); the three questions stay.
- Date: 2026-12-19

## Context

The onboarding team ([0163](0163-onboarding-team.md)) had its agents but no written order of steps: the lead's prompt held them as a numbered list. The first run ([first-run](../research/plugin-onboarder/first-run.md)) also showed a proposal that did not say which core agents were reused, what the advocate dropped or which agent overlapped a core one. The human decided that an overlap with a core agent is a warning, and that when the proposal asks the user it says so clearly for each agent, in plain words.

## Decision

1. **`workflows/onboard-repo/` is a fixed `sequence` workflow** (the default kind, [0122](0122-workflow-kinds.md)), attached with `workflows: [onboard-repo]` in `teams/onboarding/team.md` and followed by `onboarding-lead` (`read_workflow`, then each file): `explore` (scout, up to 4) -> `research` (`onboard-researcher`) -> `advocate` -> `propose` (question 1) -> `build` (the lead writes the files and runs `validate_plugin` until it is clean) -> `review` (question 2) -> `land` (question 3, at the gate, which also registers) -> `evaluate` (optional, at most 5 tasks). It copies the layout of `dev-change`: a `WORKFLOW.md`, one file per step with `agent:`, `gate:`, `next:` and `order:`, a `templates/task-input.md` and a `protocols/refusals.md`. `evaluate` names no agent: its tasks go to the new plugin's agents, which do not exist before the land.
2. **Why not another kind.**
   - Not adaptive ([0120](0120-adaptive-workflows.md)). The steps are the same for every repo and only their scope changes. A planner adds cost and could drop the advocate step, which is the point of this change.
   - Not a verification loop ([0119](0119-verification-loop-workflows.md)). That kind needs a verifier that gives a verdict on a branch's checks. Here the check is `validate_plugin`, which is deterministic and which the lead already repeats itself, and evaluation tasks are not retried ([0161](0161-plugin-onboarder-first-run-fixes.md)).
3. **The advocate pushes back once.** The lead applies its verdicts and does not ask again. What it drops is not researched again.
4. **Question 1 shows seven items**, with approve, modify or deny per item: the detected recurring tasks with evidence; the proposed plugin agents, each with the tasks it takes; the teams; the workflows; the core agents reused, and for which tasks; what the advocate dropped and every `overlaps_core` warning, as a plain sentence per agent ("agent x could maybe do the same work as default agent y") with the advocate's reason for keeping the agent or the decision to drop or reuse; and evaluate now or later with the cost estimate. It is still one question; there is no fourth. The `proposal` skill, which stays in `agents/onboarding-lead/skills/proposal/`, holds this shape, and the file review (question 2) repeats each overlap sentence from `validate_plugin`.
5. **Nothing in the gate changes.** The lead's rules, `rules/inventory.json`, `test/rules-golden.json` and the store golden are as in 0163. Only `test/features/definitions-golden.json` changes: the new workflow, the team's `workflows` and the workflow listed on the team's members.

## Consequences

The order of the steps lives in files the human can read and change, and the advocate step cannot be skipped by a plan. The lead's prompt still carries the numbered steps in short and says that where a workflow file is more precise, the file decides; the two can drift, and the test `onboard-repo-workflow.test.ts` only checks the files, the step agents and the three question names. A real run with the workflow is pending.
