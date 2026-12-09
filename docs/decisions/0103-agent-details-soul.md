# 0103. The agent details drawer shows the soul beside the role

- Status: accepted
- Date: 2026-12-09
- Changes: [0097](0097-user-and-soul-files.md) ("the page does not show `soul` or `user` yet")

## Context

Every agent has a `SOUL.md`, read right after its role ([0097](0097-user-and-soul-files.md), [0098](0098-every-agent-has-a-soul.md)), and `GET /api/agents/:id` returns it as `definition.soul`. The agent details drawer never showed it. A coverage check by the `ux-evaluator` agent failed on that, and on three smaller faults in the same drawer: the **Prompt** heading held only the `agent.md` body, not the whole prompt; the Definition table printed `subagentDefs`, `skills` and `capabilities` as `[object Object]`; and a memory note ended with its raw `<!-- msg:… -->` tag.

## Decision

- The drawer's Definition section shows, in prompt order: **Role** (the `agent.md` body, as before), then **Soul** (`SOUL.md` rendered as markdown, without its `# Soul: <name>` title line), then **Memory**. Each of Role and Soul has a one-line hint naming its file. An agent with no soul shows "No SOUL.md."
- Frontmatter values that are lists of objects print by `name`; a capability with options prints as `name (key: value, …)`. Other objects print as JSON. The table never shows `[object Object]`.
- HTML comments in memory (the `<!-- msg:<id> -->` replay tag, [0011](0011-agent-frontmatter-parsing.md), [0014](0014-atomic-turn-commit.md)) are hidden on the page; the file keeps them.
- `user/USER.md` is still not shown: it is the human's own file, the same for every agent, and the drawer is about one agent.

## Consequences

- The formatting lives in `web/src/definition.ts`, tested on its own, so new frontmatter fields with object values show readably without touching the drawer.
- The drawer is longer for every agent; the soul is under 1,200 characters by 0098, so the cost is small.
