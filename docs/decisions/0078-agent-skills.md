# 0078. Agents own skills in `skills/`, loaded by Claude when used

- Status: accepted
- Date: 2026-12-08

## Context

The architecture lists `skills/` in an agent's folder, and the agent-core research ([docs/research/agents-core](../research/agents-core/README.md)) proposed the researcher's method as skills. The first version of [0077](0077-agent-knowledge-researcher-method.md) instead loaded `knowledge/*.md` into every system prompt. That breaks two conventions: Agent Skills keep only a name and description in context and load the body when used (progressive disclosure), and a subagent can preload the skills it needs, so shared rules live in one file instead of being copied into each prompt.

In the Agent SDK, skills come from setting sources (`.claude/skills/` in the working directory or the user's home) or from plugins. We pass `settingSources: []` so the target repo's settings do not apply, and the working directory is a worktree of another repo, so neither place fits. The SDK's `plugins` option loads a local folder as a plugin, whose `skills/` become `<plugin>:<skill>`; the `skills` option enables only the listed ones; `AgentDefinition.skills` preloads skills into a subagent.

## Decision

- **`skills: [names]` in `agent.md`** lists the agent's skills, each in `skills/<name>/SKILL.md` with frontmatter `name` (the folder's name) and `description`. A missing or bad file is an error in the agent's spec. Skills need `runner: sdk`.
- **The SDK runner loads the agent's folder as a local plugin** (`skipMcpDiscovery: true`) and enables only its skills, as `<agent>:<skill>`. The system prompt names them with their descriptions; Claude loads a body with the Skill tool when it needs it.
- **A subagent file may list `skills:`**, which must be the agent's own; they become `AgentDefinition.skills`, preloaded into the subagent.
- **The gate allows the Skill tool only for the agent's own skills** (`skill_allowed/1`, fact `own_skill/2`, by bare or plugin name). Loading one is not risky in a tainted thread: it reads the agent's own folder.
- **The `knowledge/*.md` loader from the first version of 0074 is removed.** `knowledge/` holds reference material for humans.
- Native (provider) agents do not get skills; add them when one needs it.

## Consequences

- An agent's always-loaded prompt stays short; long procedures cost context only when used.
- Rules shared by an agent and its subagents live in one skill.
- The agent folder is a plugin root: Claude Code would also read an `agents/`, `commands/` or `hooks/` folder there, so agent folders must not use those names for anything else.
- Checked with one real `query()` (haiku, $0.01): the folder loaded as plugin `researcher`, its three skills were listed as `researcher:<skill>`, and the Skill tool returned a body. Preloading into a subagent is not yet checked in a real run.
- Claude Code's bundled skills still show in the init message; the `skills` option hides them from the model and the gate denies them.
