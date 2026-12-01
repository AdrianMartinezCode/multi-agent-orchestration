# E0. Effort for Claude agents

Status: planned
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

- [ ] Frontmatter test: each level loads; an unknown level is an error; unset is absent.
- [ ] Args test: `--effort high` present when set, absent when not; the fake CLI records it in a runner test.

## ADRs to write

- Effort is frontmatter, Claude only (README decision 1).
