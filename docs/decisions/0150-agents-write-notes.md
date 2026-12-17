# 0150. Agents write and use notes

- Status: accepted
- Date: 2026-12-17

## Context

[The findings](../research/agent-memory/claude-interplay.md) (H3, H3b, H4) show that scoped memory ([ADR 0125](0125-scoped-agent-memory.md)) works when it is used and is rarely used. Baseline from the audit at 2026-12-17: 22 `remember` calls in 1242 turns (researcher 13, builder 5, ux-evaluator 2, reviewer 1, data-generator 1; lead with 494 turns, ops, architect, planner and ui-lead 0) and 10 `recall` calls, all by agents that had notes. Of 17 topic files, 9 are `imported` from the old MEMORY.md, and no topic is `load: always`, so a note is read only when the agent decides to recall it.

The prompts are the cause. 15 `agent.md` files said "Use `mcp__agentbus__remember` only for a lasting lesson about …": a brake with no trigger. (The findings count 16: the 15 plus the researcher's own finish line, `agents/researcher/agent.md:28`.) `lead`, `planner` and `verifier` never mentioned memory. The researcher, whose Finish step says to add a lesson, wrote 13 of the 22.

## Decision

- **A finish step in every agent's prompt.** One shared sentence, with each agent's own domain kept from its old line:

  > Before you end a task, save at most two notes with `mcp__agentbus__remember`, and only when something taught you one about <domain>: a denied command and what worked instead, a repo command, path or convention found the hard way, a correction from your caller, a reviewer or the human, an approach that failed. Use scope `project` when it holds only for this repo, `role` otherwise.

  Where the file has a numbered **Finish** step the sentence ends that step; elsewhere it replaces the old line in place. `lead`, `planner` and `verifier` get it too (domains: running a change across agents, sizing and planning work, verifying work); `lead` has no Finish step, so it is its own paragraph. The researcher's finish step is unchanged. The SOUL and the rest of each prompt are unchanged.
- **`GUIDANCE`** (the first line of the `## Memory` block, `src/features/memory/app/render.ts`) now says when: before starting, `recall` each listed topic whose description matches the task; before ending a task, `remember` at most one or two notes and only when something taught one, with the same triggers and the scope rule. The limits (one short sentence per note, check the topics first, `forget` and re-`remember` a wrong note) stay.
- No code path changes: `remember` and `recall` are as before, and the gate allows them as before.

## Consequences

- Prompts and `GUIDANCE` are text, so the effect is measured, not assumed. The later check is the same audit count by agent over a comparable number of turns (about 1200), compared with the baseline above: more agents with a `remember`, notes in topics rather than `imported`, and `recall` before work. If most agents still write nothing, the next step is `load: always` on the few notes every task needs, or a harder trigger in the runner.
- At most two notes per task bounds the growth; the 30-notes-per-topic and 40-topics limits still apply.
- Four goldens changed on purpose: the `GUIDANCE` text in the memory, feedback and workflows goldens, and the `agent.md` text in the definitions golden.
- Rejected: a runner-side hook that asks for notes at the end of every turn (a new mechanism before we know the prompt is not enough); raising the cap above two (more notes without more signal).
- Builds on [0125](0125-scoped-agent-memory.md) and [0149](0149-one-memory-for-claude-agents.md).
