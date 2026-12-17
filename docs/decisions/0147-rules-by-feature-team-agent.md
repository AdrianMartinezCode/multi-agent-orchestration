# 0147. Gate rules by core, feature, library, team and agent

- Status: accepted
- Date: 2026-12-17

## Context

The gate's rules had grown in two places. `rules/gate.pl` held one 240-line `decide_rule/4` list in which a clause's place decided its meaning, and the same restrictions were copied across agent folders (`no_delegation` in thirteen of them, `no_verify_skip` in six, `read_only` under four names). A team could not hold a rule at all, though [ADR 0096](0096-teams.md) made teams a real unit. Any move had to keep every gate decision and its rule name, which the audit, the approvals and the page all store.

## Decision

- **Layout.** `rules/core/` (`gate.pl`, `limits.pl`, `reach.pl`), `rules/features/<feature>.pl` (one file per feature, holding `feature_rule/5` clauses and their helpers), `rules/lib/*.pl` (helpers and library rules), `teams/<id>/rules/*.pl` and `agents/<id>/rules/*.pl`. The loader reads the folders recursively, in the order lib, core, features, and consults a removed file empty so its clauses go.
- **Explicit order.** `decide_rule/4` keeps the human first and `default_deny/0` last, and between them tries `feature_rule(Feature, Agent, Action, Decision, Rule)` for each feature of `feature_order/1` and takes the first. The order no longer depends on which file loaded first. A test checks that every feature file's name is in `feature_order/1`. Rule bodies, names and in-file order did not change, so the proof of equivalence is that features sit in today's order and the one swap (`turns` before `messaging`'s `can_message/2`) is between disjoint actions.
- **Library rules.** An agent file may declare `uses(Rule)`, answered by `lib_restrict(Rule, Agent, Action, Decision, Name)` in `rules/lib/`. The rule name comes from the declaration, so every name stays what the agent's own clause had: `edit_only(Name, Subs)`, `no_edit(Name)`, `no_delegation`, `delegate_only(Name, Agents)`, `delegate_team_or(Name, Cross)`, `no_verify_skip`, `no_heldout`, `search_scope`, `heldout_ask`, `local_pages(Name)`, `local_pages_and_mockups(Name)`. A library rule only tightens. `no_verify_skip` is declared once per team, as `uses(no_verify_skip, firm)` in `teams/dev/rules/commits.pl` and `teams/ml/rules/commits.pl`, so its decisions are named `team:<id>:no_verify_skip`. `delegate_team_or` lets a team's lead delegate to the other members of its team, by the `team_lead/2` and `team_member/2` facts, and to a short list across teams.
- **Team modules.** `teams/<id>/rules/*.pl` are consulted into the module `team:<id>`, with the same `restrict/3` and `uses/1` as an agent's. They apply to every member, and their names are `team:<id>:<name>`. A team whose files do not load makes every member's decisions `rules_error/0`; other teams are not affected. How the team's and the agent's rules combine is [ADR 0148](0148-layered-rule-strengths.md).
- **Declarations in `.pl`, not frontmatter.** `uses(...)` lines sit in `agents/<id>/rules/` next to the clauses they replace. That changes no frontmatter schema, `AgentSpec` or facts, keeps restrictions where [ADR 0083](0083-agent-rules-restrict-only.md) put them with the same reload and fail-closed path, and leaves [ADR 0074](0074-adding-an-agent-guide.md) true: a new agent still needs no rules at all.
- **Golden test.** `test/rules-golden.test.ts` records the decision and rule name of every agent in `agents/` over about 300 labelled actions, with the real teams loaded, before the first rule moved ([ADR 0141](0141-post-phase-8-cleanup.md) style). It stayed byte-identical through every move; a change to it is a change of a decision and says so in its commit.
- **Inventory.** `rules/inventory.json` lists every rule, library rule, agent and team declaration, fact and limit, with its scope and strength, and `test/rules-inventory.test.ts` rebuilds it from the engine and the files, so the page can read it later.

## Consequences

- A rule has one home, so a change to `no_delegation` is one clause and one test, not thirteen files.
- A new feature file needs its name in `feature_order/1`; a test enforces it.
- Rule names are unchanged, so audit rows, approvals and the page need no change.
- Deferred: a frontmatter `restrict:` key mapping to `uses/1` (clean once the library is stable), capability lists as data, and relative `Glob`/`Grep` patterns reaching `ml-heldout` (the pattern is not in the action term, so it needs `actionTerm` to carry it).
- It extends [0033](0033-prolog-decide-clauses.md), [0034](0034-rules-folder-reload-one-gate.md), [0083](0083-agent-rules-restrict-only.md) and [0096](0096-teams.md); it supersedes nothing.
