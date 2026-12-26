# 0083. An agent's own rules, restrict-only

- Status: accepted; the queue pause is superseded by [0195](0195-broken-teams-saved-tokens-mockups-curl.md)
- Date: 2026-12-08

## Context

Phase 3 of [docs/research/agent-packages](../research/agent-packages/README.md). What an agent may do comes from its frontmatter as facts and from `rules/*.pl`, which every agent shares ([0032](0032-prolog-facts.md), [0034](0034-rules-folder-reload-one-gate.md)). A policy for one agent ("the builder never runs `git push`", "the lead asks before delegating") that no frontmatter field expresses needs a clause in `gate.pl`, mixed with everyone's rules. The architecture's target layout has had `agents/<id>/rules/*.pl` since iteration 1, never built.

## Decision

- **`agents/<id>/rules/*.pl`** holds the agent's rules, consulted into the Prolog module `agent:<id>`, so two agents' clauses never clash. Each file defines `restrict(Action, Decision, Name)` clauses over the same action terms as `gate.pl` (`send(To)`, `tool(Name, bash(Raw, Cmd))`, `create_task(To, Ws)`, `custom_tool(Name, Input)`, `turn`, …). The shared facts (`tainted`, `thread_hops/1`, `own_tool/2`, …) are visible from the module.
- **Restrict-only.** `decide/4` runs rule → **restrict** → taint → grant. After `decide_rule/4`, every `restrict/3` answer for the acting agent's action is collected and the strictest (deny > ask > allow) replaces the decision only when it is stricter; the rule is then named `<id>:<Name>` (`builder:no_push`). An agent's rules can turn allow into ask or deny and ask into deny, never loosen anything, so `gate.pl` stays the single place that says what is possible. A grant ([0037](0037-approvals-grants.md)) can approve an agent rule's `ask`, as for any ask; nothing overrides a deny. A decision other than `allow`, `ask` or `deny`, or an error while running `restrict/3`, counts as deny (fail closed).
- **Reloaded on change**, like `rules/`: the signature now covers `agents/*/rules/*.pl`; a changed file is reconsulted into its module, a removed one is consulted empty so its clauses go.
- **A file that does not load** is a `rules_error/0` for that agent's decisions only (other agents decide as before). Its turn check then pauses the queue, like a broken `rules/*.pl` ([0035](0035-thread-limits-turn-check.md)), so nothing runs half-ruled; the error is printed once per change.
- **Read-only to agents**, like `rules/` ([0034](0034-rules-folder-reload-one-gate.md)): agents edit only inside their worktrees (`edit_in_workspace/2`).

## Consequences

- One agent's policy is one small file next to its `agent.md`, with no change to `gate.pl` or TypeScript.
- Rules can only tighten, so an agent folder cannot grant itself anything; widening a permission still needs a frontmatter field or a `gate.pl` change and an ADR.
- A typo in one agent's rules pauses the queue when that agent's turn comes up; the fix applies on the next decision.
