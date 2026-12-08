# 0094. Agents that may push are not stopped by Claude's deny list; caller tokens are never read

- Status: accepted
- Date: 2026-12-08
- Changes: [0027](0027-claude-invocation-flags.md) (a blanket `git push` deny for Claude agents)

## Context

In the first real run of `ops` shipping a change ([0091](0091-ops-ships-and-updates-server.md)), its `git push origin claude/<name>` passed our gate (`ship.pl`) and was then refused by Claude Code itself: "Permission to use Bash has been denied". Both Claude runners pass `permissions.deny` with `Bash(git push:*)` for every agent, so `builder`'s pushes to `claude/` branches ([0089](0089-builder-pushes-claude-branches.md)) never worked either. Ops stopped and asked instead of rewording the command.

Ops also noticed that a saved outside caller token (`data/externals/<name>.token`, written by `pnpm cli external add --save`) can be opened by any agent's read tools. With outside callers about to approve gate requests, an agent holding such a token could act as that session.

## Decision

- **`claudeDeny(spec)`** replaces the fixed list in both runners: `Bash(git push:*)` stays denied unless the agent's `bash:` lists `git push`. Then its own rules decide where it pushes (`builder`'s `push.pl`, `ops`'s `ship.pl`). The `.env` read denies stay for everyone.
- **The gate denies read tools on caller tokens** (`secret_path/1`): any path containing `/data/externals/` or ending in `.token`, before `read_only_tool/1`.

## Consequences

- `builder` and `ops` can push as their rules allow; every other Claude agent keeps both layers.
- The token rule covers Read, Grep, Glob and LS. An agent that may run an interpreter (`builder`'s `.venv/bin/python`, `uv run python`) could still read the file through it; Bash stays risky in tainted threads. Keeping tokens out of agents' reach entirely (outside the repo, or in the OS keychain) is the stronger fix, left for when the approval tools ship.
