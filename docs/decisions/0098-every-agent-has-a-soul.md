# 0098. Every agent has a SOUL.md

- Status: accepted
- Date: 2026-12-09
- Changes: [0097](0097-user-and-soul-files.md)

## Context

ADR 0097 made `agents/<id>/SOUL.md` optional, for agents whose replies the human reads. The human asked for one in every agent. Every agent's reply is read by someone: the human, a lead passing it on, or a caller deciding on it. And the role prompts already carried scattered stance lines ("you never take another agent's numbers on trust") mixed into their steps.

## Decision

- **Every folder in `agents/` has a `SOUL.md`**, checked by `test/agents-folder.test.ts`.
- **One shape**: `# Soul: <name>`, then **Stance.** (what the agent values and refuses), **Voice.** (how its replies read) and **When unsure.** Under 1,200 characters, with no numbered steps.
- **Procedure stays in `agent.md`**: steps, tools, output formats and limits. A soul adds the attitude behind them and must not contradict them. The role and the gate still win (0097's guidance line).
- `agent.md` bodies are left as they are. Stance lines already in them stay, so behaviour does not shift until a real run shows a duplicate worth removing.
- The `add-agent` skill has a `templates/SOUL.md`.

## Consequences

- Each agent's prompt grows by a few hundred characters, in the stable prefix.
- A new agent needs one more file; the folder test names it when it is missing.
- If a soul and a role disagree, the role wins by the prompt's own guidance, but the disagreement is a bug to fix in the soul.
