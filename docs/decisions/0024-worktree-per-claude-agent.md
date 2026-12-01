# 0024. One git worktree per Claude Code agent

- Status: accepted
- Date: 2026-12-01

## Context

A Claude Code agent edits files. It must not touch the user's own checkout, and its edits must stay in one known place so the gate can check paths (ADR 0022, `edit_in_workspace/2`).

## Decision

- Frontmatter `workspace:` names a git repo (resolved from the project root, ADR 0020).
- The runner creates `data/worktrees/<agent>` with `git worktree add` on branch `agent/<agent>` the first time the agent runs, reusing the branch if it already exists, and reuses the folder afterwards. `data/` is git-ignored.
- Every Claude run for that agent uses the worktree as its cwd, and the turn token carries it as the gate's `workdir`.
- A `workspace` that is not a git repo fails the turn with a clear message (released, then failed after max attempts).

## Consequences

- The agent's work collects on its own branch; the user reviews and merges it by hand. No automatic merge, push or cleanup.
- One worktree per agent, not per thread: two threads for the same agent share the files. Fine while turns run one at a time (ADR 0020).
- A stable cwd also keeps Claude Code's session transcripts in one project folder, which `--resume` needs (ADR 0025).
