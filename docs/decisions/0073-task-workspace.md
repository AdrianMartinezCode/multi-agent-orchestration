# 0073. A task names the folder its Claude agent works in

- Status: accepted
- Date: 2026-12-08
- Extends: [0024](0024-worktree-per-claude-agent.md), [0051](0051-worktree-per-instance.md), [0065](0065-tasks-on-the-queue.md)

## Context

A Claude agent's repo is fixed in its `agent.md` (`workspace:`, ADR 0024). Every task handed to the coder or the researcher works on that one repo (`data/sandbox` for both), and `create_task` takes only `agent` and `input`. A coder is only useful on the repo the caller has in mind, so the folder has to be chosen per task (per instance) by the caller, not once per agent. It must not let a caller point an agent at any folder on the machine.

## Decision

- **`create_task` takes an optional `workspace`**: the agent tool, the outside sessions' tool (`/mcp/external` and the stdio bridge) and `POST /api/tasks`. It is stored on the task (`tasks.workspace`, schema v11) and shown with it.
- **Normalised before the gate.** TypeScript resolves the path (absolute, `~/…`, or relative to the project root), follows symlinks, and replaces it with the top of its git repo. A path that does not exist, is not in a git repo, or is given to an agent that is not `route: claude-code` is refused as a bad request.
- **`workspaces:` in `agent.md`** lists the folders a task may name for that agent (same path forms). A requested repo must be one of them or inside one. The agent's default `workspace:` counts as one too.
- **The gate decides.** The action term becomes `create_task(To, Ws)`, with `Ws` the normalised path or `none`, so a grant covers one folder only (ADR 0037). Facts `workspace_root(Agent, Dir)` come from both keys. A new rule `workspace_allowed/2` denies a named folder outside every root of `To`; it runs after `accepts_tasks/2` and before the delegation guards. The human, allowed everything by `human_any/0`, may name any repo.
- **A default is optional.** A claude-code agent needs `workspace:` or `workspaces:`. With only `workspaces:`, every task to it must name a folder (refused otherwise), and a plain message to it fails the turn with a clear error.
- **Where the run works.** A turn of the task's own agent in the task's thread, when the task names a folder, runs in a worktree of that repo: `<worktrees>/<agent>@task@<id>` on `agent/<agent>@task@<id>` in the named repo, whatever the agent's `kind`. A folder of its own is needed because the agent's shared worktree belongs to another repo. Static agents still run one turn at a time (ADR 0049). Everything else (other agents in that thread, tasks without a folder, plain messages) works as before.
- **Not inherited.** A task a running task creates names its own folder; it does not take its parent's.
- **Cleanup** (`pnpm cli worktrees`, the details panel) reads each instance's repo from its task, so `ahead` and `--prune` look at the right repo.
- **The coder** becomes `kind: instantiated`, accepts tasks from anyone, and keeps `data/sandbox` as its default; the human adds their repos to its `workspaces:`.

## Consequences

- One coder definition serves any allowed repo, one worktree and branch per task in that repo, and the human reviews and merges each branch there.
- `workspaces:` is the whole allowlist: an empty one means a task can only use the default.
- Worktrees now also live in other repos' `.git/worktrees`; `--prune` removes them from the right repo, and anything not pruned stays for the human.
- The page's task form does not ask for a folder yet; the API does.
