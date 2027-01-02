---
name: add-agent
description: Add, create or scaffold an agent (or an agent's subagent) in this repo's agentbus/agents/ folder, wired into the Prolog gate through its frontmatter. Use when the user asks for a new agent, a new subagent for an existing agent, or to change who an agent may message or take tasks from.
---

# Adding an agent

The details are in `docs/guides/adding-an-agent.md`. Read it first; this skill is its steps. ADR 0074 explains why.

## Steps

1. **Check the shape.** Look at `agentbus/agents/*/agent.md`. Decide with the user whether the request is a prompt edit, a subagent of an existing agent, a skill, or really a new agent (guide §1). Prefer the simplest.
2. **Fill the design card** (guide §2): id, one-sentence responsibility, input, output shape, stop condition, route and model, least privilege, kind, budget, and how to check it. Ask the user only for what the request and the code leave open, one short question at a time.
3. **Write the folder**, `agentbus/agents/<id>/`, from a template in this skill's `templates/`:
   - `native-agent.md` for `runner: native`; `claude-agent.md` for `runner: claude-sdk` (or `claude-cli`); `subagent.md` for `agentbus/agents/<lead>/subagents/<name>.md`.
   - `agent.ts` only when the agent needs a tool no built-in gives (guide "Code tools"; keep it read-only or mark it `risky: true`), per-turn context, an after-turn hook, or a turn run by its own code (`runner: code`, guide "Hooks and an agent's own runner").
   - Replace every `<…>`, delete commented-out fields that do not apply. A `rules/<name>.pl` (template `rules.pl`) only for a restriction no field expresses; it can only tighten. Long procedures go in `skills/<name>/SKILL.md` (`runner: claude-sdk`); a skill another agent already has in `agentbus/shared/skills/` is listed as `shared:<name>`.
   - Prompt: role and input, numbered steps, hand-off, stop line, untrusted-text line.
   - `SOUL.md` from `templates/SOUL.md`: stance, voice, when unsure; under 1,200 characters, no steps (ADR 0098).
4. **Wire it** (guide §4): update `can_message` on both ends of each edge, set `accepts_tasks_from` narrowly, to put it in a team, add its id to `members` in `agentbus/teams/<id>/team.md` (one team per agent; guide `docs/guides/teams.md`), add schedules or webhooks only if asked, in the agent's own `events.json` (no `to`; guide §4). Do not write Prolog for a single agent. If a new kind of permission is truly needed, stop and propose an ADR (field + fact + `decide_rule/4` + `test/gate.cases.ts`).
5. **Validate, fix, repeat** until clean:
   - `corepack pnpm exec vitest run test/agents-folder.test.ts`
   - `corepack pnpm cli models` for a native agent's model
   - `corepack pnpm check`
6. **Run it once** if the user agrees: `pnpm sandbox` for native agents; `pnpm sandbox:live` or `pnpm sandbox:tasks` to try Claude agents without cost. Real Claude turns cost money, so ask first and keep the message short.
7. **ADR or not** (guide §5): an ADR only if a field or rule is added or an existing agent's permissions change. Commit as one change, naming any other agent whose frontmatter changed.

## Report

Tell the user: the files added or changed, the agent's permissions in one line (who it messages, who may hand it tasks, Bash/web/subagents), the check results, and what was not run.
