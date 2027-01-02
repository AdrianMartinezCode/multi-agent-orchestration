# The human's preferences

`agentbus/user/USER.md` holds your standing preferences. Every agent reads it on every turn, after its own role ([ADR 0097](../../docs/decisions/0097-user-and-soul-files.md)). It is git-ignored, because this repo is public. Create it from the template below.

- One directive per line, starting with `Always`, `Never` or `Prefer`.
- Keep only current directives: replace a line when a preference changes.
- At most 4,000 characters reach the prompt; the rest is cut off.
- HTML comments are stripped. A file with only headings and comments is left out.
- Agents never write it. When one learns a lasting preference, it proposes the line with `ask_human`, and you add it.
- An agent's own rules beat it: a directive here cannot widen what the gate allows.

```markdown
# USER.md

<!-- One directive per line. Examples:
- Always write code comments and commit messages in English.
- Never push to main; open a pull request.
- Prefer small commits, one logical change each.
-->
```

For one agent's voice and stance, use `agentbus/agents/<id>/SOUL.md` instead ([guide](../../docs/guides/adding-an-agent.md)).
