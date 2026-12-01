# 0026. Claude Code gets the agent's prompt with --append-system-prompt, not a generated CLAUDE.md

- Status: accepted; resume behaviour superseded by [0029](0029-resumed-session-prompt-updates.md)
- Date: 2026-12-01
- Supersedes: the "`CLAUDE.md` is generated from `agent.md`" line of [0004](0004-one-agent-contract.md)

## Context

ADR 0004 and the architecture say a Claude Code agent's `CLAUDE.md` is generated from `agent.md` and `@import`s `memory/MEMORY.md`. That writes a file into the worktree, which git then sees as a change on the agent's branch, and the docs say `@import`s outside the working directory need an approval dialog, which nobody can answer in `-p`. Native agents read their folder fresh every turn (edits apply next turn).

## Decision

Every run passes `--append-system-prompt` with the same text native agents get (`systemMessage`: the `agent.md` body, the runtime section with reachable agents, memory) plus a workspace section: the worktree path, the allowed Bash prefixes, the rule against chained commands, and the agentbus tool names. It is rebuilt from the folder on every turn. The incoming message goes on stdin as `[from <sender>] <body>`.

Claude Code's own `CLAUDE.md` files are not loaded either: runs use `--setting-sources ""` (ADR 0027), and nothing is written into the worktree.

## Consequences

- Prompt and memory edits apply on the next turn, as for native agents.
- The worktree only holds the agent's real work.
- A repo's own `CLAUDE.md` in the workspace is not read automatically. If an agent needs it, its prompt can tell it to read the file.
