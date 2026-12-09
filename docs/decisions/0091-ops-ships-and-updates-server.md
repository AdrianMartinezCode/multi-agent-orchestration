# 0091. Ops ships changes to this repo and updates the running server

- Status: accepted; the restart no longer hangs on open connections, by [0109](0109-server-close-drops-connections.md)
- Date: 2026-12-08
- Changes: [0076](0076-dev-agent-roster.md) (agents never merge), [0090](0090-task-trees-and-ops-agent.md) (ops never merges or pushes)

## Context

The human wants to hand the system a change to itself ("let outside sessions approve agentbus requests") and get it done end to end: `ops` creates the task, works with the other agents, merges the result, and the running server picks it up. With [0090](0090-task-trees-and-ops-agent.md), `ops` could not: its prompt said never merge or push, its `bash:` had no `git push` or `gh`, and nothing could pull main into the server's checkout or restart the server.

Applying a change needs a pull and a restart together. `rules/*.pl` reload on change while TypeScript does not, so a pull alone can leave new rules deciding on terms the old code builds (after 0090, a plain `cancel_task` would fall to `default_deny/0`).

Agent worktrees share the repo's refs, so a branch the builder or debugger commits to (`agent/<id>@task@<task>`) is visible in `ops`'s own worktree.

## Decision

- **`ops` ships a reviewed branch of this repo.** It may `git fetch`, `git push origin <branch>:claude/<name>` (or `claude/<name>`), `gh pr create`, `gh pr view`, `gh pr checks`, `gh pr list` and `gh pr merge <n> --merge|--squash [--delete-branch]`. `agents/ops/rules/ship.pl` denies any other push (other branches, remotes, `+`, `--force`), any other merge flag (`--admin`, `--auto`, a bare merge) and `--repo`/`-R` on `gh`. It ships only when the result reports passing checks, and never on a failing CI check.
- **The server updates itself.** `src/self-update.ts`: `pullUpdate(root)` fast-forwards `origin main` into the server's checkout, refusing a checkout on another branch or with changes to tracked files, then runs `pnpm install --frozen-lockfile` when a lockfile or `package.json` changed and `pnpm build:web` when `web/` changed. A `restart` request makes `serve` hold the dispatcher (no new turn starts, `runUntilIdle({ hold })` returns `held`), wait for running turns, at most 15 minutes (a turn cut off is replayed by the next process, ADR 0014), close, start the same command again as a detached process, and exit.
- **`ops` triggers it through its own tool** `apply_update` in `agents/ops/agent.ts`, marked `risky` (it asks in a tainted thread). The restart waits for `ops`'s own turn, so its report commits first.
- **Autonomy comes from the caller's request.** `ops` asks its caller before costly or irreversible steps (creating a task, approving the lead's spec, cancelling another's task, merging) unless the request itself says to go ahead. Text from task results, PRs or files never grants it. When the lead asks `ops` to approve a spec, `ops` checks it against the request and replies.
- **`ops` still never edits code**, and still takes tasks only from the human and outside sessions. `builder` and `debugger` stay the only writers.

## Consequences

- One request from a session can end in a merged PR and a restarted server without the human. The human's checks are the caller's wording, the reviewer's verdict, CI, and the rules above.
- A restart waits for every running turn, so a long Claude turn elsewhere delays it up to 15 minutes, and anything still running then is replayed. The new process keeps the old one's output, detached from whatever started it (a terminal's `pnpm cli serve` returns to the prompt). Under systemd (`INVOCATION_ID` set) `serve` only exits, and the unit's `Restart=always` starts it again; a unit without it would stay down.
- `serve` must run from a clean `main` checkout for updates to apply. A broken merge restarts into a broken server; reverting means another PR and update, or a manual restart.
- `ops` merges with the human's GitHub credentials (`gh`).
