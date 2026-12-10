# Documentation

Start with the [guides](#guides) to use the project, the [architecture](architecture.md) to understand it, and the [decisions](decisions/README.md) to learn why it is the way it is.

## Guides

How to use it.

| Guide | Covers |
| --- | --- |
| [Getting started](guides/getting-started.md) | Install, models and the catalog, the CLI, the agents in this repo |
| [The web page](guides/web-page.md) | The page, its HTTP API, sandboxes that need no model |
| [Claude Code agents](guides/claude-code-agents.md) | `runner: claude-cli \| claude-sdk`, worktrees, the researcher |
| [Rules, approvals and questions](guides/rules-and-approvals.md) | The Prolog gate, limits, approvals, `ask_human` |
| [Tasks and outside sessions](guides/tasks-and-orchestrators.md) | Task tools, `external:` callers, the agentbus plugin, watching runs |
| [Feedback](guides/feedback.md) | `give_feedback` on finished tasks, the `feedback` agent, memory notes the human approves |
| [Teams](guides/teams.md) | `teams/<id>/team.md`, `team:<id>` addresses, the lead's team block, `team_routes/2` |
| [Workflows](guides/workflows.md) | `workflows/<name>/` folders of markdown, the generated router, `workflows:` in `agent.md`/`team.md`, `read_workflow`, `pnpm cli workflows` |
| [Webhooks and schedules](guides/outside-events.md) | Waking agents from outside, tainted threads |
| [Capabilities](guides/capabilities.md) | `capabilities:` (the browser), their options and gate rules, adding a new one |
| [Adding an agent](guides/adding-an-agent.md) | When to add one, the design card, every frontmatter field, the checklist |

The `agentbus` Claude Code plugin has its own setup notes in [plugin/README.md](../plugin/README.md).

## Architecture

[architecture.md](architecture.md) is the design as a whole: the agent contract, the agent definition, components, messaging, persistence and recovery, model routing, the UI, conversations and instances, and the logic programming.

## Decisions

[decisions/](decisions/README.md) holds one Architecture Decision Record (ADR) per design choice, numbered in order, with an index. Accepted ADRs are never rewritten; a later ADR supersedes them.

## Plans

Each iteration was planned as a set of epics before it was built.

| Iteration | Plan |
| --- | --- |
| 1 | [Two agents, a durable queue, a CLI](plan/iteration-1/README.md) |
| 2 | [HTTP server, live page, startup token](plan/iteration-2/README.md) |
| 3 | [Claude Code as an agent](plan/iteration-3/README.md) |
| 4 | [The gate in Prolog](plan/iteration-4/README.md) |
| 5 | [Limits, approvals, outside events](plan/iteration-5/README.md) |
| 6 | [The page as a React app](plan/iteration-6/README.md) |
| 7 | [Agent kinds, instances, effort and Claude subagents](plan/iteration-7/README.md) |
| 8 | [Instance metrics and questions to the human](plan/iteration-8/README.md) |
| 9 | [Rework the page](plan/iteration-9/README.md) |
| 10 | [N providers, fallback chains and task routers](plan/iteration-10/README.md) |
| 11 | [Agent core: tasks, outside orchestrators, Agent SDK runner](plan/iteration-11/README.md) |

## Research

Background reading done before larger decisions.

| Topic | Led to |
| --- | --- |
| [Free LLM routing](research/free-llm-routing/README.md): what freellmapi and OmniRoute do | [ADR 0062](decisions/0062-providers-chains-routers.md) |
| [Agents core](research/agents-core/README.md): terminal-accessible agents and a researcher agent | [ADR 0063](decisions/0063-standalone-agents-and-external-orchestrators.md) |
| [Agent definition](research/agent-definition/README.md): how the field defines and adds agents | [ADR 0074](decisions/0074-adding-an-agent-guide.md) |
| [ML agents](research/ml-agents/README.md): best practice for training models, and a proposed roster of ML agents (module 3 first) | [ADR 0087](decisions/0087-ml-agent-roster.md) |
| [Workflows](research/workflows/README.md): how to describe procedures agents follow, and what an engine would add | [ADR 0108](decisions/0108-workflows.md) |
| [UI agents](research/ui-agents/README.md): existing UI evaluation skills and what the papers say about LLM usability evaluation | [ADR 0101](decisions/0101-ui-quality-team.md) |
| [Adaptive architecture](research/adaptive-architecture/README.md): architecture sized to the project (small stays simple, structured follows conventions, messy is restructured step by step), and the components it needs | [ADR 0127](decisions/0127-shared-skills-architecture-fit.md) (phase 1) |
