# Teams of agents: how frameworks do it

Read on 2026-12-09 for [ADR 0096](../../decisions/0096-teams.md) and the [iteration 12 plan](../../plan/iteration-12/README.md).

## Frameworks

| Framework | How a team is declared | Who callers address | What the lead does | Results |
| --- | --- | --- | --- | --- |
| LangGraph `create_supervisor` ([ref](https://reference.langchain.com/python/langgraph-supervisor/supervisor/create_supervisor), [migration](https://docs.langchain.com/oss/python/migrate/langgraph-supervisor)) | `create_supervisor(agents=[…], model)`; a supervisor can be an agent of another one (hierarchy). The package is in maintenance; LangChain now suggests one supervisor calling workers as tools | The top graph only | Routes and combines; `create_forward_message_tool` passes a worker's answer on unchanged | Back to the supervisor (`output_mode`) |
| CrewAI hierarchical ([docs](https://docs.crewai.com/en/learn/hierarchical-process.md)) | `Crew(agents, tasks, process=hierarchical, manager_agent=…)` | The crew (`kickoff`) | Plans, delegates by role, checks outcomes | One crew result |
| AutoGen / AG2 ([selector](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/selector-group-chat.html), [Magentic-One](https://microsoft.github.io/autogen/stable/_sources/user-guide/agentchat-user-guide/magentic-one.md.txt)) | `RoundRobinGroupChat`, `SelectorGroupChat` (an LLM picks the next speaker from members' descriptions), `Swarm` (handoffs, no lead), `MagenticOneGroupChat` (orchestrator with task and progress ledgers); nesting through `SocietyOfMindAgent` | The team (`run()`) | Selects, or plans and re-plans | `TaskResult` with the transcript |
| Microsoft Agent Framework ([docs](https://learn.microsoft.com/agent-framework/workflows/orchestrations)) | Builders for sequential, concurrent, handoff, group chat, Magentic | The workflow | Manager plans, assigns, checks | Workflow output; approvals pause it |
| OpenAI Agents SDK ([handoffs](https://openai.github.io/openai-agents-python/handoffs/), [multi-agent](https://openai.github.io/openai-agents-python/multi_agent/)) | No team object: `handoffs=[…]` or `agent.as_tool()` | The entry agent | Handoff: steps out. Manager: keeps the answer | From whoever ends |
| Claude Code agent teams ([docs](https://code.claude.com/docs/en/agent-teams)) | Lead session spawns named teammates; runtime `config.json` with `members`, per-agent mailboxes, a shared task list with locked claims | The lead, and the user may message any teammate directly | Creates and assigns tasks, combines results | A teammate going idle notifies the lead |
| Google ADK / A2A ([ADK](https://adk.dev/workflows/collaboration/), [A2A](https://aaif.io/blog/a2a-v1-0-a-builder-s-guide-part-1-discovery-tasks-and-clients)) | `LlmAgent(sub_agents=[…])`, a tree; one parent per agent | A2A has no group address: a team is one agent with one card, backed by its orchestrator | Transfers, or calls sub-agents as tools | Task-mode sub-agents return with `finish_task` |

## What most share, and what goes wrong

1. **From outside, a team looks like one agent: its lead.** Only Claude Code also lets a human reach members directly. Bypassing the lead can leave its plan stale.
2. **Two lead styles.** A manager keeps control and owns the answer (CrewAI, Magentic, agents-as-tools, Claude Code). A router hands off and steps out (OpenAI handoffs, Swarm, ADK transfer). Managers are easier to audit.
3. **The lead is a bottleneck and paraphrases.** Every result passes through its context. Fixes: pass worker answers through unchanged, workers return only their final message.
4. **Leads that do the work themselves, and delegation loops** (CrewAI, Claude Code). Guards: round and stall limits, restricted candidates.
5. **Nesting wraps a team as an agent.** Claude Code forbids nested teams; LangGraph suggests flattening independent workers.
6. **Membership exclusivity is rarely stated.** ADK's tree allows one parent; others allow reuse without isolating state.
7. **Coordination is a shared transcript or a shared task list.** Broadcast group chat is expensive; task lists scale better.
8. **UIs** show a team as a tree or panel of members, the lead first, per-member transcripts, handoffs in traces, approvals at the lead.

## What this means here

- Our tasks already give the manager style: the lead hands work out with `create_task`, results come back to it as messages, and it owns the task's result (point 2). That is what `lead` and `ml-planner` do today.
- A team as an address resolving to its lead matches point 1 and A2A (one agent per team from outside). Direct member addressing stays, as the human asked; the page shows those tasks under the member so the lead's view is not assumed.
- Point 4 is already guarded: the delegation guards (depth, cycles, open tasks, budgets, [ADR 0067](../../decisions/0067-delegation-guards.md)) and the lead's `restrict/3` that denies edits.
- Point 3 stays a prompt matter for now: the lead quotes members' reports instead of rewriting them.
- Flat teams and one team per agent (points 5 and 6) keep "which lead routes this" unambiguous.
