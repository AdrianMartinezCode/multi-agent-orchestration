# 0148. Layered rule precedence with strengths

- Status: accepted
- Date: 2026-12-17

## Context

Agent rules were restrict-only ([ADR 0083](0083-agent-rules-restrict-only.md)): they could tighten what the core decided and never loosen it. That cannot say "this team grants its members something the core denies by default", and it cannot say "this rule holds for the whole team, whatever a member writes". With teams holding rules ([ADR 0147](0147-rules-by-feature-team-agent.md)) both are needed, and they must not let a team or agent file open what the gate guards: secrets, limits, workspace isolation.

## Decision

- **Levels, from least to most specific:** core (the one `decide_rule/4` answer), the agent's team, the agent. The core and feature split is a file split, not two levels: dispatch gives one candidate.
- **Three strengths.** `default`: a more specific level may replace it either way. `firm`: a more specific level may only make it stricter. `invariant`: no level below changes it.
- **Core strengths** are `rule_strength(Name, Decision, Strength)` facts in `rules/core/gate.pl`, keyed by name and decision because some names decide both ways (`turn_limit/1`, `accepts_tasks/2`). Nothing else changed in the feature files; everything not listed is `default`.
  - `invariant`: `human_any/0` allow; deny of `secret_path/1`, `human_answers_only/1`, `hop_limit/1`, `turn_limit/1`, `task_budget/1`, `task_depth/1`, `task_cycle/1`, `open_tasks/1`, `capability_denied/2`. These are the secrets, the limits and the capability denials: loosening any of them is a security change, not a policy.
  - `firm`: deny of `bash_simple/1` (the prefix model depends on it), `edit_in_workspace/2` (worktree isolation), `workspace_allowed/2`, `accepts_tasks/2` (the receiver's consent is its own config, so a sender's team must not override it); `amend_memory/4` ask and deny (a feedback note into memory must keep asking). A `firm` deny behaves as an `invariant` deny, as nothing is stricter than deny; the two differ for allow and ask only.
  - `turn_limit/1` allow is `default`: an invariant allow would stop agents from tightening turns. `bash_allowed/2`, `default_deny/0` and `read_only_tool/1` are `default`, so a team can allow `ls` where core denies it and restrict a read core allows.
- **Candidates.** A level gives `restrict(Action, D, N)` (`default`, tightens), `uses(Rule)` and `uses(Rule, Strength)` (the library answer, tightens whatever its strength; the strength only sets how far the levels below may go) and `rule(Action, D, Strength, N)` (may loosen or tighten). `rule/4` is the only loosening form, so `git grep "rule("` finds every possible loosening, and none ships.
- **Resolution** (`resolve_levels/6`) folds team then agent over a state of decision, rule name, a Floor (the strictest decision a `firm` rule above fixed) and a Lock (an `invariant` rule above):
  1. A level, unless locked, takes its general candidates and the tighten candidates stricter than the current decision, and drops any looser than the Floor.
  2. Of those it applies the highest strength, then the strictest decision (deny, ask, allow), then the first found.
  3. A `firm` candidate raises the Floor; an `invariant` one locks the levels below. A `firm` or `invariant` tighten candidate that is not stricter still raises the Floor or locks, so a team's firm rule holds against an agent's `rule/4` even where the core already denied.
  4. Taint and grant run after, as before: taint raises a risky allow to ask, a grant turns an ask into allow, nothing overrides a deny.
- **What it means for the three steps asked for.** A higher strength from a less specific level beats a lower one below (Lock and Floor); at equal strength the more specific level wins (a later level replaces the decision); ties in one level go by strength, then strictness, then order. One reading is deliberate: tightening from below always passes a `firm` rule, so an agent's `default` deny beats a team's `firm` allow, and only loosening is blocked. Read literally, the first step would let a team's `firm` allow stop an agent from tightening its own work.
- **A loosening shows in the name:** `<source>:<name>[loosens:<previous rule>]`, for example `team:t:allow_ls[loosens:bash_allowed/2]`. The name already flows into the audit, steps, approvals and `describeDecision`, so a trace view can flag past decisions with no schema change; `loosenedRule(rule)` in `src/core/domain/gate.ts` parses it. An optional `GateResult.loosened` field was the alternative and was not taken.
- **`invariant` in team and agent files is for deny only.** A team or agent `rule/4` or `uses/2` that gives `invariant` with an allow or an ask is a `rules_error` candidate, named `<source>:rules_error`, and denies. If it were allowed, a team could write an `invariant` allow and stop its members from tightening what the team opened. A more specific `invariant` that would be looser than a less specific `firm` rule therefore cannot exist: only a deny can be `invariant` there.
- **Fail closed.** A load failure of an agent or team file gives `rules_error/0` for that agent, or for every member of the team. A throw while one level runs, an unknown strength, an unknown library rule or an `invariant` non-deny is one invariant deny candidate named `<source>:rules_error`. An unknown decision counts as deny.

## Consequences

- A team or agent file can now loosen, so reviews of `rule(` lines matter. The guide says so, and the inventory test checks that no shipped file has one.
- A new core guard has to be added to `rule_strength/3` to be protected; `test/rules-inventory.test.ts` lists names with their strength and checks each `rule_strength/3` name has a feature rule.
- Within the shipped rules every candidate is `default` and tightening, so the golden is unchanged: the outcome and the name equal today's strictest-wins fold.
- Rejected: reading the first step literally (a `firm` allow would block an agent's own tightening); a strength argument on every `feature_rule` clause (touches about 60 clauses, no gain over a name table); a `GateResult.loosened` field (a schema change in audit and steps for a view that does not exist yet).
- Extends [0033](0033-prolog-decide-clauses.md), [0037](0037-approvals-grants.md), [0039](0039-tainted-threads.md), [0083](0083-agent-rules-restrict-only.md), [0096](0096-teams.md) and [0147](0147-rules-by-feature-team-agent.md). It supersedes the restrict-only part of 0083 for files that use `rule/4`; `restrict/3` and `uses/1,2` keep 0083's meaning.
