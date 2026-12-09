# 0110. Workflow lookup through the team, and live sub-workflow paths

- Status: accepted
- Date: 2026-12-09

## Context

Two bugs came out of the review of PR #114 ([0108](0108-workflows.md)).

1. A name that an agent and its team both list resolved only through the agent: its own folder, then the shared one. The team's folder was never tried, so `Agent.load()` threw when only `teams/<id>/workflows/<name>/` existed, and with a shared folder the agent got the shared workflow while the other members got the team's. `pnpm cli workflows` had the same gap.
2. The gate's `own_workflow/2` facts held every sub-workflow path, computed once at `Agent.load()`. `read_workflow` and the router reload the folder on every call, so a sub-workflow added while the server runs showed in the router and was then denied by the gate.

## Decision

Supersedes the **Lookup** and **Gate** bullets of 0108; the rest of 0108 stands.

- **Lookup is an ordered list of owners.** `resolveWorkflow(root, owners, name)` takes the first folder with a `WORKFLOW.md` among the owners' `workflows/<name>/`, then the shared one. An agent's own names use `[agent, team]` (just `[agent]` outside a team); a team's names use `[team]`. So an agent's name resolves to its folder, then its team's, then the shared one; a team's name to the team's folder, then the shared one. Never merged. An agent can now attach a workflow that lives in its team's folder without the team listing it; it could already read every workflow its team lists, so nothing new becomes readable outside the team.
- **The gate allows any path below an attached root.** `own_workflow(Agent, Name)` holds root names only; `read_workflow(W)` is allowed when the first `/`-segment of `W` is one of them (`workflow_root/2`). Whether the sub-workflow exists is the tool's answer: it reloads the folder from the root's `dir` and returns `error: no workflow '<path>'` for a path it does not find, and it can never leave that folder. Restrict rules still see the full path.
- `WorkflowDef.paths` and `subPaths` are removed.
- `pnpm cli workflows` attaches an agent's names through `[agent, team]` too.

Rejected: rebuilding the paths on every gate call (file I/O while building facts); hiding unlisted sub-workflows from the router (breaks "an edit shows at once").

## Consequences

- A sub-workflow added while the server runs is readable at once. A new root name in `workflows:` still needs `Agent.load()`.
- The gate is looser by design: `read_workflow("dev-change/anything")` is allowed for an attached `dev-change`, and the audit log shows allowed reads of missing paths. No data leaks, since only loaded sub-workflow names under the root's folder match.
