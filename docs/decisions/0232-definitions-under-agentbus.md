# 0232. The definitions live under `agentbus/`

- Status: accepted
- Date: 2027-01-02
- Carries out decision 6 of [ADR 0225](0225-one-core-two-stacks.md) ([plan](../plan/infrastructure/e12-definitions-folder.md))

## Context

What the server loads for this repo sat in eight folders at the root, beside the code. A plugin already keeps the same things in one folder, `.agentbus/`.

## Decision

- `agents/`, `teams/`, `shared/`, `rules/`, `config/`, `templates/`, `evals/` and `user/` are in `agentbus/`. `data/` stays at the root. A plugin's layout does not change. No rule, agent or team changed beyond its paths.
- `--agents` defaults to `agentbus/agents`. The default models file is `config/models.json` next to that folder, else `agentbus/config/models.json` under the working directory.
- `serve` and `run` refuse an agents folder that does not exist. For a folder named `agents`, the message names the new path.
- Eval cases at a git ref from before the move are read from the old paths. A case change lands only under `agentbus/`.
- The rules version hash leaves out the `agentbus/` prefix, so the move alone does not change it.

## Consequences

- A running server is updated by hand, never by the self-update: it reads these folders from its checkout ([steps](../guides/getting-started.md#updating-a-server-from-before-agentbus)).
- Older ADRs, plans and research keep the old paths.
- A branch made before the move that adds a file to one of the old folders has to move it.
