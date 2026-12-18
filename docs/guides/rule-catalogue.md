# Rule catalogue

The library rules an agent, team or plugin may declare in a `rules:` list, with the parameters each takes. A plugin author learns no Prolog: the loader checks every entry against this catalogue and writes the `uses(...)` clauses itself ([ADR 0154](../decisions/0154-project-plugins.md), decision 7). The data is `rules/lib/catalogue.json`; `test/rule-catalogue.test.ts` keeps it in step with the `lib_restrict/5` clauses in `rules/lib/*.pl`.

## What the catalogue is

One entry per library rule: its `params`, the `decisions` it can give, the `strengths` it allows and a sentence of `means`. Core agents and teams may use `rules:` too, beside their own `rules/*.pl` files.

## Writing `rules:`

A list in the frontmatter of `plugin.md`, `team.md` or `agent.md`. An entry is a rule name, or a one-key mapping from the rule name to its parameters and an optional `strength`:

```yaml
rules:
  - no_delegation
  - no_verify_skip: { strength: firm }
  - edit_only: { name: own_area, paths: [/src/audio, /runs] }
  - delegate_only: { name: asks_reviewer, agents: [reviewer, researcher] }
```

- In `plugin.md` an entry applies to every agent of the plugin; in `team.md` to every member of the team; in `agent.md` to that agent. An agent gets the plugin's entries first, then its own.
- A short agent name in `agents` means the plugin's own agent first, then core's (`reviewer` is `audio.reviewer` when the plugin has it).
- `strength` is `default` (the default), `firm` or `invariant`. A rule can only tighten what is above it; `firm` also stops a level below from loosening it, `invariant` stops every level below from changing the outcome ([ADR 0148](../decisions/0148-layered-rule-strengths.md)). `invariant` is allowed only for rules that give nothing but `deny`.
- The gate shows the rule as `<agent id>:<name>`, for example `audio.mixer:own_area`.

## Parameter types

| Type | A value is | Becomes |
|---|---|---|
| `name` | a lowercase word: `a-z`, `0-9`, `_`, starting with a letter. The gate shows it as `<agent>:<name>`. | an atom |
| `agents` | a list of agent ids: `reviewer`, `audio.reviewer`. | a list of quoted atoms |
| `paths` | a list of folders that start with `/`, inside the workspace: names of `A-Z a-z 0-9 . _ @ + ~ -`, no `.`, `..` or empty part. | a list of quoted atoms |

The clause is built only from values that passed their type, written as quoted Prolog terms. YAML text is never pasted into it, so no value can add a `rule/4` clause or a `:-` directive.

## Decisions and strengths

`deny` stops the action; `ask` stops it until the human approves that one call. `invariant` is for rules that give only `deny`: `heldout_ask` gives `ask`, so it allows `default` and `firm` only.

## Rules

| Rule | Parameters | Decisions | Strengths | Example entry → clause |
|---|---|---|---|---|
| `no_delegation` | none | deny | default, firm, invariant | `no_delegation` → `uses(no_delegation).` |
| `delegate_only` | `name`, `agents` | deny | default, firm, invariant | `delegate_only: { name: asks_scout, agents: [scout] }` → `uses(delegate_only(asks_scout, [scout])).` |
| `delegate_team_or` | `name`, `agents` | deny | default, firm, invariant | `delegate_team_or: { name: flow_only, agents: [researcher] }` → `uses(delegate_team_or(flow_only, [researcher])).` |
| `edit_only` | `name`, `paths` | deny | default, firm, invariant | `edit_only: { name: own_area, paths: [/src/audio, /runs] }` → `uses(edit_only(own_area, ['/src/audio', '/runs'])).` |
| `no_edit` | `name` | deny | default, firm, invariant | `no_edit: { name: read_only }` → `uses(no_edit(read_only)).` |
| `no_verify_skip` | none | deny | default, firm, invariant | `no_verify_skip: { strength: firm }` → `uses(no_verify_skip, firm).` |
| `no_heldout` | none | deny | default, firm, invariant | `no_heldout` → `uses(no_heldout).` |
| `search_scope` | none | deny | default, firm, invariant | `search_scope` → `uses(search_scope).` |
| `heldout_ask` | none | ask | default, firm | `heldout_ask` → `uses(heldout_ask).` |
| `local_pages` | `name` | deny | default, firm, invariant | `local_pages: { name: local_only }` → `uses(local_pages(local_only)).` |
| `local_pages_and_mockups` | `name` | deny | default, firm, invariant | `local_pages_and_mockups: { name: local_only }` → `uses(local_pages_and_mockups(local_only)).` |

What each one means is in the `means` field of `rules/lib/catalogue.json`.

## Mistakes the loader names

Each is a load error that names the file and the field (`agents/mixer/agent.md: "rules[1].edit_only.paths" ...`). A list with an error gives no clauses; core and the other plugins load as before:

- an unknown rule name (`rules[0]`);
- a parameter the rule does not declare, or a required one missing (`rules[0].edit_only.size`);
- a value of the wrong type, such as a path without a leading `/`, a `..` part, or text that is not a word, an agent id or a path (`rules[0].edit_only.name`);
- a `strength` the rule does not allow, such as `invariant` on `heldout_ask` (`rules[0].heldout_ask.strength`).

Making the gate deny every action of a plugin's agents as `rules_error` while a list has errors is the next step of the plan; until then the errors are collected per plugin by `loadRuleAssignments`.

## Adding a library rule

Write the `lib_restrict/5` clause in `rules/lib/*.pl` and add its entry to the catalogue; the catalogue test fails until both exist.
