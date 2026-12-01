# E0. Effort for Claude agents

Status: done
Depends on: none
Read first: [README decision 1](README.md), ADR [0011](../../decisions/0011-agent-frontmatter-parsing.md), [0026](../../decisions/0026-claude-system-prompt-flag.md), `src/agent.ts`, `src/claude/args.ts`

## Goal

A Claude agent's effort is set from its folder.

## Scope

- Frontmatter `effort`: one of `low`, `medium`, `high`, `xhigh`, `max`; anything else is a load error naming the allowed values. Allowed on any agent, used only by `route: claude-code`.
- `claudeArgs` adds `--effort <level>` when set.
- `GET /api/agents/:id` shows it (frontmatter), so the details panel does too.
- README: the field.

## Acceptance

- [x] Frontmatter test: each level loads; an unknown level is an error; unset is absent.
- [x] Args test: `--effort high` present when set, absent when not; the fake CLI records it in a runner test.

## ADRs to write

- [0047](../../decisions/0047-claude-effort.md): effort is frontmatter, Claude only (README decision 1).

## As built

- **Code:**
  - `Effort` type in `src/types.ts` and `AgentSpec.effort?`.
  - `EFFORTS` and the check in `src/frontmatter.ts`.
  - `Agent.load()` copies it.
  - `claudeArgs` adds `--effort` after `--model`.
  - The details panel shows it with the other frontmatter, with no page change needed.
- **CLI check (2.1.333):** `claude -p --effort low` succeeds. `--effort bogus` prints "Unknown --effort value 'bogus' — ignoring it and using the default effort", which is why the value is validated on load.
- **Tests:**
  - `test/agent.test.ts`: every level loads; unset is absent; an unknown value is a load error naming the field.
  - `test/claude-args.test.ts`: `--effort` is passed only when set.
  - `test/claude-runner.test.ts`: the fake CLI records `--effort low` for an agent that sets it, and no flag otherwise.
