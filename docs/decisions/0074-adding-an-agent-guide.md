# 0074. Adding an agent: a guide, an `add-agent` skill, and a test over `agents/`

- Status: accepted
- Date: 2026-12-08

## Context

Agents are folders ([0004](0004-one-agent-contract.md), [0011](0011-agent-frontmatter-parsing.md)). Their frontmatter has grown over ten iterations: routes, runners, kinds, tasks, workspaces, budgets and subagents, each in its own ADR. Nothing says in one place how to add an agent. The [target layout in the architecture](../architecture.md#agent-definition) lists folders that are not built (`rules/`, `knowledge/`, `skills/`, `events.yaml`) and fields that do not exist (`tools`, `subscribes`). `loadSpecs` skips a broken `agent.md` without failing, so a mistake in a new agent goes unnoticed. Four of the five agents had no `description`, which `list_agents` shows to orchestrators.

The research in [docs/research/agent-definition](../research/agent-definition/README.md) points to a short list of what matters. The most common failures of multi-agent systems are an unclear role or task, a missing stop condition, and no check of the output. The definition formats in use share the same fields: a name, a description that says when to call the agent, instructions, a tool allowlist, a model and limits.

## Decision

- **A guide, `docs/guides/adding-an-agent.md`, is the source of truth.** It covers:
  - when an agent is the right shape (versus a prompt edit, a subagent or a skill);
  - a design card to fill first: responsibility, input, output, stop, runner, least privilege, instances, cost, check;
  - the folder as built, and every frontmatter field with its Prolog fact and gate rule;
  - the system prompt's shape: role and input, steps, hand-off, stop, trust, memory;
  - wiring: directed `can_message` edges, `accepts_tasks_from`, events;
  - when an ADR is needed, how to check the agent, and a checklist.
- **Permissions stay facts, not per-agent Prolog.** A new agent needs no Prolog. A new kind of permission is a field, a fact, a named `decide_rule/4` clause before `default_deny/0`, gate cases and an ADR, in one change. Clauses in `rules/` never name a specific agent.
- **A project skill, `.claude/skills/add-agent/`, runs the guide for Claude Code.** Its `SKILL.md` holds the steps and the validate → fix loop and links to the guide rather than repeating it. `templates/` holds a native agent, a Claude agent and a subagent; templates stay out of `agents/` because the server loads every folder there.
- **`test/agents-folder.test.ts` checks the real `agents/` folder.** Every agent:
  - loads, and has a one-line `description` and a prompt;
  - has a lowercase id;
  - messages only agents that exist, never itself;
  - accepts tasks only from callers that can exist;
  - has Claude-only fields only if it is a `claude-code` agent;
  - lists Bash prefixes without shell syntax.
- **`description` is expected on every agent.** The four agents that had none get one.
- **An ADR is needed only when an agent changes the design.** That means a new field or rule, or a change to what an existing agent may do. An agent built from existing fields is described in its commit.

## Consequences

- One page to read before adding an agent; the field table must be updated with any new frontmatter field (the ADR that adds it says so).
- A broken or miswired agent fails `pnpm check` instead of disappearing from the server.
- The skill and the guide can drift. The skill is kept thin so that the guide is the only place with details.
- The architecture's target layout stays as the long-term picture; the guide says which parts are built.
