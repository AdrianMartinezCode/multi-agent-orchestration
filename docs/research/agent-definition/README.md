# How the field defines and adds agents

Desk research, 2026-12-08, behind [ADR 0074](../../decisions/0074-adding-an-agent-guide.md) and [the adding-an-agent guide](../../guides/adding-an-agent.md). Every source below was read directly, except where a line says "abstract only" or "from memory". AgentVerse was not read.

## Papers and engineering posts

**MAST, "Why Do Multi-Agent LLM Systems Fail?" (Cemri et al. 2025)**: <https://arxiv.org/html/2503.13657v3>
- The paper sorts 14 failure modes into three groups:
  - System design: disobey task spec 11.8%, step repetition 15.7%, unaware of termination conditions 12.4%, loss of history 2.8%, disobey role spec 1.5%.
  - Task verification: incorrect verification 9.1%, no or incomplete verification 8.2%, premature termination 6.2%.
  - Inter-agent misalignment: includes failing to ask for clarification, 6.8%.
- Improving the role specifications alone raised ChatDev's success rate by 9.4%, with the same model.
- Recommends explicit termination conditions and conversation patterns, and simple single-purpose agents over multitasked ones. Prompt tweaks alone give inconsistent results; it calls for structural fixes.

**MetaGPT**: <https://arxiv.org/html/2308.00352>
- Each role has a profile (name, profile, goal, constraints) and its own skills or tools.
- Agents exchange structured documents (requirements, designs) rather than free chat.
- Agents publish and subscribe on a shared message pool, by role. An agent acts once its inputs exist.
- The engineer gets executable feedback: it runs the tests and retries up to 3 times.

**CAMEL (inception prompting)**: <https://ar5iv.labs.arxiv.org/html/2303.17760>
- Role prompts fix the roles: "Never flip roles! Never instruct me!", one instruction per turn.
- A fixed reply format ("Solution: … Next request.") and an explicit end token, `<CAMEL_TASK_DONE>`.
- Failures it observed: role flipping, repeating the instruction back, replies that promise action but give none, and endless loops.

**Multi-Agent Collaboration Mechanisms: A Survey (Tran et al. 2025)**: <https://arxiv.org/html/2501.06322v1>
- It models an agent as model (with memory and system prompt), objective, environment, input and output.
- Roles grounded in domain knowledge make the system modular. Poorly specified roles cause disputes, or gaps no agent covers.
- A badly designed multi-agent system can lose to one well-prompted agent; compare against a single-agent baseline.

**AutoGen** (<https://arxiv.org/abs/2308.08155>) and **ChatDev** (<https://arxiv.org/abs/2307.07924>), abstract only
- AutoGen: "conversable" agents that mix LLMs, human input and tools.
- ChatDev: a "chat chain" decides what agents discuss, and "communicative dehallucination" decides how.
- From memory, not checked: AutoGen agents are defined by `system_message`, `human_input_mode` and an `is_termination_msg` check.

**Building effective agents (Anthropic)**: <https://www.anthropic.com/engineering/building-effective-agents>
- Start with the simplest thing that works; add complexity only when measurements show a gain.
- Design tools as carefully as prompts, so that mistakes are hard to make.
- Set stopping conditions and pause for a human at checkpoints or blockers. Test in a sandbox first.

**How we built our multi-agent research system (Anthropic)**: <https://www.anthropic.com/engineering/multi-agent-research-system>
- Each delegated task states an objective, an output format, the tools and sources to use, and its boundaries; vague tasks led to duplicated work.
- Put effort-scaling rules in the prompt: early versions started 50 subagents for simple queries.
- Save the plan to outside memory. Subagents write big outputs to storage and pass back a reference.
- Evaluate early on about 20 real queries. Judge outcomes rather than steps, with an LLM judge using a rubric, and test by hand too.

**Effective context engineering (Anthropic)**: <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>
- Write the system prompt at the "right altitude": neither hard-coded if-else rules nor vague. Split it into sections.
- Keep the tool set small, with no overlap between tools. Keep notes in persistent files. Subagents return condensed summaries.

## File and folder conventions

- **Claude Code subagents** (<https://code.claude.com/docs/en/sub-agents>): one `.claude/agents/*.md` per agent.
  - Only `name` and `description` are required, and `description` decides when Claude delegates.
  - Optional fields include `tools`, `model`, `maxTurns`, `skills`, `memory` and `effort`.
  - The docs advise granting only the tools an agent needs, and keeping the files in version control.
- **Agent Skills** (<https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices>): `SKILL.md` with `name` and `description` (what it does and when to use it). Only those two load at startup; the body and linked files load on demand.
- **AGENTS.md** (<https://agents.md/>): plain markdown with no required fields; the nearest file in the directory tree wins.
- **OpenAI Agents SDK** (<https://openai.github.io/openai-agents-python/agents/>): `name`, `instructions`, `model`, `tools`, `handoffs`, `handoff_description`, guardrails, `output_type`.
- **CrewAI** (<https://docs.crewai.com/en/concepts/agents>): `role`, `goal`, `backstory` (required), plus `tools`, `llm`, `allow_delegation` (off by default) and `max_iter`.
- **A2A Agent Card** (<https://a2a-protocol.org/latest/specification/>): `name`, `description`, `capabilities`, `skills[]` (each with a description, tags, examples, input/output modes) and `securitySchemes`.
- **Letta** (<https://docs.letta.com/guides/agents/memory-blocks>): memory blocks with `label`, `description`, `value`, `limit` and `read_only`.

| Field | Claude subagent | OpenAI SDK | CrewAI | A2A card | MetaGPT | Ours (`agent.md`) |
|---|---|---|---|---|---|---|
| Name | `name` | `name` | `role` | `name` | name | folder id, `name` |
| When to call it | `description` | `handoff_description` | – | `description` | profile | `description` |
| Instructions | body | `instructions` | role, goal, backstory | – | goal, constraints | body |
| Tool allowlist | `tools` | `tools` | `tools` | `skills` | skills | `bash`, `web`, `subagents`, enforced by the gate |
| Model | `model` | `model` | `llm` | – | – | `model` |
| Who it may delegate to | – | `handoffs` | `allow_delegation` | – | subscriptions | `can_message`, `accepts_tasks_from` |
| Limits | `maxTurns` | – | `max_iter` | – | 3 retries | `rules/limits.pl`, `max_budget_usd` |
| Output contract | – | `output_type` | – | output modes | structured docs | prompt (hand-off step) |
| Memory | `memory` | – | – | – | – | `memory/MEMORY.md` |

## Skill or doc

The skill best-practices page describes a skill as a repeatable procedure that Claude runs on demand. A skill costs only its name and description until it triggers. It should use checklists with a validate → fix → repeat loop, stay under 500 lines, and link reference files one level deep.

Inference (not stated on the page): use both, as decided in [ADR 0074](../../decisions/0074-adding-an-agent-guide.md):
- a plain doc as the source of truth for humans;
- a thin skill that runs the steps and links to the doc rather than repeating it.
