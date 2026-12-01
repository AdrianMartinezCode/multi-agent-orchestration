# 0047. Effort for Claude agents is frontmatter

- Status: accepted
- Date: 2026-12-01

## Context

The human asked how effort is set when a Claude agent runs, and whether it can be set properly. The runner passed no effort, so every turn used the CLI default. `claude` accepts `--effort <level>` with `-p`. Checked with CLI 2.1.333: `--effort low` runs, and an unknown value only prints a warning and falls back to the default.

## Decision

- **`effort:` in `agent.md`**, one of `low`, `medium`, `high`, `xhigh`, `max`, checked when the agent loads. Any other value is a load error naming the allowed values, so a typo shows up instead of silently running at the default.
- `claudeArgs` passes `--effort <level>` when it is set. Unset passes nothing, so the CLI default applies.
- **Claude agents only.** Native agents may carry the field but ignore it, because the free OpenRouter models share no effort setting. Mapping it for providers that support one is a later choice.
- Like other frontmatter, it is read on every turn, so a change applies on the agent's next message. A resumed session gets the new effort from the flag; nothing in the session stores it.

## Consequences

- Effort is per agent and visible in the agent's details.
- Per-message effort (for example, higher for a hard task) is not possible. It would need a field on the message, and nothing asks for it yet.
