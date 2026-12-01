# E4. Claude instances

Status: done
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

- [x] Worktree test: two threads give two worktrees on two branches; a static agent gets one; an unsafe thread id is refused.
- [x] Runner test with the fake CLI: two instantiated turns in different threads record different `cwd`; an edit in one instance's worktree is denied for the other.
- [x] CLI test: `worktrees --prune` keeps a worktree with commits ahead or pending work, removes an idle clean one.

## ADRs to write

- [0051](../../decisions/0051-worktree-per-instance.md): instantiated Claude agents get a worktree per thread (README decision 6; extends 0024).

## As built

- **Naming differs from the plan:** `<worktreesDir>/<agent>@<thread>` on `agent/<agent>@<thread>`, not `<agent>/<thread>`. A nested path would put a worktree inside the agent's own worktree, and `agent/<agent>/<thread>` cannot coexist with an existing `agent/<agent>` branch. See ADR 0051.
- **`src/claude/worktree.ts`:**
  - `worktreeName` gives the folder and branch, and checks the thread id (`[A-Za-z0-9][\w-]{0,63}`).
  - `ensureWorktree(agent, workspace, dir, thread?)`.
  - `instanceWorktrees(dir)` lists `<agent>@<thread>` folders.
  - The runner passes the thread for `kind: instantiated`.
- **`src/claude/instances.ts`:**
  - `listInstances` adds commits ahead (`git rev-list --count HEAD..<branch>` in the workspace), uncommitted changes (`git status --porcelain`), and pending and running messages from the store.
  - `prunable` and `removeInstance` (`git worktree remove` + `git branch -d`).
  - `defaultWorktreesDir`, now also used by `stack.ts`.
- **CLI:** `pnpm cli worktrees [--prune]` (`worktrees` in `src/cli/commands.ts`).
- **Page:** `instances` in `GET /api/agents/:id`, without `path` or `workspace`. The details panel shows the `Instances` component (`web/src/components/Instances.tsx`) only when there are some.
- **Tests:**
  - `test/worktree.test.ts`: per-thread worktrees and branches next to an existing `agent/<id>`, reuse, listing, unsafe ids.
  - `test/claude-runner.test.ts`: two threads run in `coder@t1` and `coder@t2`, and in t1 an Edit inside `coder@t2` is denied.
  - `test/worktrees-cli.test.ts`: listing, and pruning only the idle clean one (and its branch) while keeping ahead, pending and dirty.
  - `web/test/agent-details.test.tsx`: the instances table.
- **Real run (`serve`, real Claude Code):**
  - Two researcher threads, `q1` and `q2`, ran in `researcher@q1` and `researcher@q2`, both listed in the agent's details as idle, clean and 0 ahead.
  - `pnpm cli worktrees --prune` removed both, with their branches.
  - The prompt asked for `pwd`, which researcher's `bash:` list does not allow, so it was denied by `bash_allowed` as expected.
