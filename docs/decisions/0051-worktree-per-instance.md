# 0051. Instantiated Claude agents get a worktree per thread

- Status: accepted
- Date: 2026-12-01
- Extends: [0024](0024-worktree-per-claude-agent.md) (one worktree per Claude agent stays for static agents)

## Context

Since ADR 0050, an instantiated agent (ADR 0049) runs turns in several threads at once. ADR 0024 gave each Claude agent one worktree, "fine while turns run one at a time". Two turns editing the same working tree at once would mix their changes, and the edit rule could not keep one instance out of another's files ([iteration 7](../plan/iteration-7/README.md), decision 6).

## Decision

- **Where an instantiated Claude agent works:** `<worktrees>/<agent>@<thread>` on branch `agent/<agent>@<thread>`, created from the workspace on first use and reused after. Static agents keep `<worktrees>/<agent>` on `agent/<agent>`.
- **Why `@`, not the plan's `<agent>/<thread>`:**
  - A folder inside the agent's own worktree would nest one worktree in another.
  - A branch `agent/<agent>/<thread>` cannot exist next to an existing `agent/<agent>` branch: git refs are paths.
  - `@` cannot appear in an agent id (`[\w-]+`), so the name splits back into agent and thread.
- **Thread ids:** they must match `[A-Za-z0-9][\w-]{0,63}`. Generated ids (`t-xxxxxxxx`) always do. Any other id fails the turn with a clear error, released and then failed like other run errors, rather than naming a folder or branch.
- **The gate:** the turn's `workdir`, and so `edit_in_workspace/2`, is the instance's worktree. One instance cannot edit another's files.
- **Sessions:** they are already per (agent, thread) (ADR 0025), and each instance's cwd is stable, so `--resume` keeps working. A session started in the agent's old shared worktree is not found from the new cwd; the runner already clears it and starts fresh (ADR 0029).
- **Cleanup is the human's:**
  - `pnpm cli worktrees` lists the instance worktrees: pending work in the thread, commits ahead of the workspace's checked-out branch, uncommitted changes.
  - `--prune` removes, with their branches, only those with nothing pending, nothing uncommitted and nothing ahead. A worktree git cannot read counts as dirty and is kept.
  - Nothing is removed automatically.
- **The page:** `GET /api/agents/:id` lists the agent's instances, with paths relative to the worktrees folder, and the details panel shows them.

## Consequences

- Parallel instances of a Claude agent never share files, and their work stays on separate branches for the human to review or merge.
- Worktrees pile up, one per thread. `--prune` clears the empty ones, and the rest hold work the human should look at first.
- A thread id with other characters (one picked through the API, say) cannot reach an instantiated Claude agent. Generated ids are unaffected.
