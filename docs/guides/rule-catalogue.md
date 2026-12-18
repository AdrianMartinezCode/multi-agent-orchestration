# Rule catalogue

Outline only: epic E4 of the [project plugins plan](../plan/project-plugins/README.md) writes this guide in full ([ADR 0154](../decisions/0154-project-plugins.md), decision 7). The data is `rules/lib/catalogue.json`; `test/rule-catalogue.test.ts` keeps it in step with the `lib_restrict/5` clauses in `rules/lib/*.pl`.

## What the catalogue is

One line: the library rules an agent, team or plugin may declare, as data, with the parameters each takes, so a `rules:` entry can be checked without Prolog.

## The entry format

One line each for `params` (`name` and `type`), `decisions`, `strengths` and `means`.

## Parameter types

One line each for `name` (a lowercase word, the rule name the gate shows as `<agent>:<name>`), `agents` (a list of agent ids) and `paths` (a list of folders that start with `/`, inside the workspace).

## Decisions and strengths

One line on what `deny` and `ask` do, and on why `invariant` is only for rules that give nothing but `deny` ([ADR 0148](../decisions/0148-layered-rule-strengths.md)).

## Rules

One heading per rule, each with a parameter table, the decisions, the strengths, one example `rules:` entry and the `uses(...)` term it becomes:

- `no_delegation`
- `delegate_only`
- `delegate_team_or`
- `edit_only`
- `no_edit`
- `no_verify_skip`
- `no_heldout`
- `search_scope`
- `heldout_ask`
- `local_pages`
- `local_pages_and_mockups`

## Writing `rules:` in a manifest

One line each for the entry syntax in `plugin.md`, `team.md` and `agent.md`, where a plugin-wide entry applies, and what a strength does.

## Mistakes the loader names

One line each for an unknown rule, a parameter the catalogue does not declare, a value of the wrong type, and `strength: invariant` on an ask rule.

## Adding a library rule

One line: write the `lib_restrict/5` clause in `rules/lib/*.pl`, add its entry to the catalogue, and the catalogue test fails until both exist.
