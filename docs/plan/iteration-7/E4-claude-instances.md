# E4. Claude instances

Status: planned
Depends on: E3
Read first: [README decision 6](README.md), ADR [0024](../../decisions/0024-worktree-per-claude-agent.md), [0025](../../decisions/0025-claude-sessions.md), `src/claude/worktree.ts`, `src/claude/runner.ts`

## Goal

Two turns of an instantiated Claude agent in different threads never share a working tree.

## Scope

- `ensureWorktree` takes the thread for instantiated agents: `<worktreesDir>/<agent>/<thread>` on branch `agent/<agent>/<thread>`; static agents keep `<worktreesDir>/<agent>` (ADR 0024). Thread ids are checked to be safe path parts.
- The turn's `workdir` (and so the edit rule) is the instance's worktree.
- `pnpm cli worktrees` lists instance worktrees (agent, thread, branch, commits ahead, whether the thread has work); `--prune` removes those with nothing queued or claimed and no commits ahead of the workspace's branch.
- `GET /api/agents/:id` lists the agent's instances: thread, worktree path relative to the worktrees folder, session, running or not; the details panel shows them.

## Acceptance

- [ ] Worktree test: two threads give two worktrees on two branches; a static agent gets one; an unsafe thread id is refused.
- [ ] Runner test with the fake CLI: two instantiated turns in different threads record different `cwd`; an edit in one instance's worktree is denied for the other.
- [ ] CLI test: `worktrees --prune` keeps a worktree with commits ahead or pending work, removes an idle clean one.

## ADRs to write

- Instantiated Claude agents get a worktree per thread (README decision 6; extends 0024).
