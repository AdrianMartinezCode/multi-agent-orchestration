# 0097. A shared `user/USER.md` and an optional `SOUL.md` per agent

- Status: accepted; SOUL.md made required by [0098](0098-every-agent-has-a-soul.md); the page shows the soul since [0102](0102-agent-details-soul.md)
- Date: 2026-12-09

## Context

OpenClaw splits an agent's prompt by owner: `AGENTS.md` (operating rules), `SOUL.md` (persona and tone), `USER.md` (the human, as `Always` / `Never` / `Prefer` directives) and `MEMORY.md` (what the agent learned), in one fixed order. Each part has a guidance line saying it gives way to higher-priority instructions. Letta's `persona` and `human` memory blocks and ChatGPT's two custom-instruction fields split the prompt the same way ([research](../research/agent-soul-user/README.md)).

Our `agent.md` body already holds the rules and the role, and `memory/MEMORY.md` holds the notes. Nothing describes the human. Preferences the human repeats are copied into several prompts or lost. Claude agents run with empty setting sources, so even `~/.claude/CLAUDE.md` does not reach them. A few agents talk to the human directly (`ops`, `lead`, `researcher`), and their voice is mixed into their procedure.

## Decision

- **`user/USER.md`** at the project root, next to `agents/` and `teams/`, is the human's standing preferences, one directive per line. It is git-ignored, because the repo is public. `user/README.md` holds the template. An untracked file never makes the server's checkout dirty, so `apply_update` ([0095](0095-updates-keep-agent-notes.md)) is unaffected. Every agent reads it on every load. HTML comments are stripped. A file with only headings and comments is left out. It is capped at 4,000 characters: anything past that is cut off, with a line saying so.
- **`agents/<id>/SOUL.md`** is optional and holds the agent's voice and stance. Only that agent reads it. Use it for agents whose replies the human reads. Task workers keep their persona in their role.
- **Prompt order**: `agent.md` body, `## Soul`, `## The human`, `## Runtime`, team block, `## Memory`, `## Context`, then `## Workspace` for Claude agents. The stable parts come first, so the cached prefix stays the same. Each new section starts with a guidance line: follow it unless your role or the gate says otherwise.
- **Agents do not write either file at runtime.** No tool writes them; the only runtime write tool is `remember`, which writes `MEMORY.md`. The `## The human` guidance line tells the agent to propose a new preference to the human with `ask_human`. The human edits the file.
- **No new gate rule.** Claude agents edit only inside their own worktree (`edit_in_workspace/2`), so an edit to either file reaches the served checkout only through a branch the human merges. A deny rule would also stop `builder` from editing an agent's `SOUL.md` when the human asks it to. This drops the gate rule from the research proposal.
- **Subagents get neither file**, as they get no other part of the parent's prompt today.
- **Edits apply on the next turn.** Both files are read in `Agent.load()`, like `agent.md`. A changed file changes the prompt hash, so a resumed Claude session gets the new prompt in its next message ([0029](0029-resumed-session-prompt-updates.md)).
- **`GET /api/agents/:id`** returns `soul` and `user` beside `systemPrompt` and `memory`, not inside `frontmatter`.
- No `IDENTITY.md` or `BOOTSTRAP.md`: agents are named by their folder and created by the human ([0074](0074-adding-an-agent-guide.md)).

## Consequences

- `user/USER.md` lives only in the server's checkout and is not backed up by git. Agents' worktrees do not have it, which does not matter, because the prompt is built from the server's folder.
- One edit to `user/USER.md` changes every agent's prompt. Each running Claude session then carries one extra copy of its prompt (ADR 0029). That is a reason to keep the file short.
- A preference no longer needs copying into each prompt. An agent-specific rule still belongs in that agent's `agent.md`.
- The human, not the agent, decides what goes in either file. OpenClaw lets the agent evolve its own soul; we do not, because a tainted thread could make a bad edit permanent.
- There is one human, so there is one profile. Outside callers (`external:*`) are the same human today and see the same file. Per-caller profiles wait until there is a second person.
- The page does not show `soul` or `user` yet; the API returns both.
