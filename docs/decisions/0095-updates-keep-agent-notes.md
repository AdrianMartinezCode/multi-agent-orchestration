# 0095. Updates keep agents' notes; ops gets stale branches updated

- Status: accepted
- Date: 2026-12-08
- Changes: [0091](0091-ops-ships-and-updates-server.md)

## Context

The first end-to-end `ops` run (task `t_a001b3e1`, $11.74) built, reviewed and merged its change (PRs #93, #94), then stopped twice:

1. **Its PR conflicted with main**, which had moved while the lead worked. Its rules let it hand work only to `debugger` and `lead`, and the builder could only fast-forward a branch. The fix went through the lead and ended as two PRs, one of them only to restore an ADR index line.
2. **`apply_update` refused** because `agents/data-generator/memory/MEMORY.md` was modified in the server's checkout. Agents write their memory notes (`remember`) into the folder the server runs from, and some of those files are tracked, so any note blocks an update.

## Decision

- **`pullUpdate` ignores changes under `agents/*/memory/`** when it checks that the checkout is clean, and pulls with `--autostash`, so those notes are kept across the pull. Any other uncommitted change still stops the update.
- **The builder may `git merge origin/main`** into its own branch (`bash:`), and its prompt says how: fetch, merge with `--no-edit`, keep what both sides added on a conflict, commit, run the checks.
- **Ops may task `builder`** (`rules/operate.pl`), only to update a branch. When `gh pr view <n> --json mergeable` says `CONFLICTING`, it does so without asking when it has autonomy, then pushes the result to the same `claude/` branch as a fast-forward, which updates the PR in place.

## Consequences

- A long change no longer needs a second PR when main moves meanwhile.
- If an incoming commit changes the same memory file an agent just wrote to, the autostash can conflict and the pull fails; `apply_update` reports it, and the human resolves it in the checkout.
- The builder's merges stay inside its own worktree and branch; only `ops` and the builder push, to `claude/` branches.
