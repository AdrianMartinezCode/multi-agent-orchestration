# Documentation

Start with the [guides](#guides) to use the project, the [architecture](architecture.md) to understand it, and the [decisions](decisions/README.md) to learn why it is the way it is.

## Guides

How to use it.

| Guide | Covers |
| --- | --- |
| [Getting started](guides/getting-started.md) | Install, models and the catalog, the CLI, the agents in this repo |
| [The web page](guides/web-page.md) | The page, its HTTP API, sandboxes that need no model |
| [Claude Code agents](guides/claude-code-agents.md) | `runner: claude-cli \| claude-sdk`, worktrees, the researcher |
| [Antigravity agents](guides/antigravity-agents.md) | `runner: antigravity-cli`, what the gate denies, accepted risk and what is not verified |
| [Rules, approvals and questions](guides/rules-and-approvals.md) | The Prolog gate, its layers and strengths, decision traces, limits, approvals, `ask_human` |
| [Tasks and outside sessions](guides/tasks-and-orchestrators.md) | Task tools, `external:` callers, the agentbus plugin, watching runs |
| [Memory](guides/memory.md) | Agent notes by role and project, `remember`/`recall`/`forget`, `pnpm cli memory`, the Memory view, the human's Claude Code notes |
| [Feedback](guides/feedback.md) | `give_feedback` on finished tasks, the `feedback` agent, memory notes the rated agent reviews |
| [Evals](guides/evals.md) | Scorecards of agents and teams from stored traces, eval profiles, case files and fixtures, suite runs (`pnpm cli evals run`, `run_eval`), held-out cases, denials per task |
| [Teams](guides/teams.md) | `teams/<id>/team.md`, `team:<id>` addresses, the lead's team block, `team_routes/2` |
| [Workflows](guides/workflows.md) | Graphs of steps that the server runs: shapes, runs, the defaults, the `workflow` tool, `workflows:` in `agent.md`/`team.md`, `pnpm cli shapes` |
| [The skill store](guides/skills.md) | Skills in the database as versions, `pnpm cli skills`, what a start does with the skill files; agents do not load from it yet |
| [Webhooks and schedules](guides/outside-events.md) | Waking agents from outside, tainted threads |
| [Capabilities](guides/capabilities.md) | `capabilities:` (the browser, the dev server), their options and gate rules, adding a new one |
| [Adding an agent](guides/adding-an-agent.md) | When to add one, the design card, every frontmatter field, the checklist |
| [Project plugins](guides/plugins.md) | Agents from another repo: `.agentbus/` layout, `plugin.md`, ids, trust, the six agentbus tools and `pnpm cli plugins` |

The `agentbus` Claude Code plugin has its own setup notes in [plugin/README.md](../plugin/README.md).

## Code standards

[Code standards](standards/README.md): layout, component kinds and names, and code patterns for `src/`. Read them before writing server code ([ADR 0206](decisions/0206-entity-first-code-standards.md)).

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
| 12 | [Teams of agents](plan/iteration-12/README.md) |

Two refactors were planned the same way: [feature modules and one tool-call chain](plan/feature-modules/README.md) and [the full hexagonal layout](plan/hexagonal/README.md).

Later work is planned by topic, not by iteration: [project plugins](plan/project-plugins/README.md), [evals](plan/evals/README.md), [automatic labelling](plan/evals-labelling/README.md), [the Antigravity runner](plan/antigravity-cli/spec.md), [the bug-hunt team](plan/bug-hunt/spec.md) and [one store of skills](plan/skill-store/README.md).

## Research

Background reading done before larger decisions.

| Topic | Led to |
| --- | --- |
| [Free LLM routing](research/free-llm-routing/README.md): what freellmapi and OmniRoute do | [ADR 0062](decisions/0062-providers-chains-routers.md) |
| [Agents core](research/agents-core/README.md): terminal-accessible agents and a researcher agent | [ADR 0063](decisions/0063-standalone-agents-and-external-orchestrators.md) |
| [Agent definition](research/agent-definition/README.md): how the field defines and adds agents | [ADR 0074](decisions/0074-adding-an-agent-guide.md) |
| [ML agents](research/ml-agents/README.md): best practice for training models, and a proposed roster of ML agents (module 3 first) | [ADR 0087](decisions/0087-ml-agent-roster.md) |
| [Workflows](research/workflows/README.md): how to describe procedures agents follow, and what an engine would add | [ADR 0108](decisions/0108-workflows.md), superseded by [ADR 0221](decisions/0221-workflow-graphs.md) |
| [UI agents](research/ui-agents/README.md): existing UI evaluation skills and what the papers say about LLM usability evaluation | [ADR 0101](decisions/0101-ui-quality-team.md) |
| [Teams](research/teams/README.md): how agent frameworks group agents | [ADR 0096](decisions/0096-teams.md) |
| [Soul and user](research/agent-soul-user/README.md): splitting who an agent is from who it works for | [ADR 0097](decisions/0097-user-and-soul-files.md) |
| [Verification loops](research/verification-loops/README.md) and [adaptive workflows](research/adaptive-workflows/README.md): maker and verifier loops, plans sized to the task | [ADR 0119](decisions/0119-verification-loop-workflows.md) and [ADR 0120](decisions/0120-adaptive-workflows.md), superseded by [ADR 0221](decisions/0221-workflow-graphs.md) |
| [Agent parallelism](research/agent-parallelism/README.md): whether agents should split work into small parallel tasks, with a small benchmark of review helpers | [ADR 0209](decisions/0209-reviewer-works-alone.md) |
| [Agent memory](research/agent-memory/README.md): memory scopes and selective loading | [ADR 0125](decisions/0125-scoped-agent-memory.md), [ADR 0149](decisions/0149-one-memory-for-claude-agents.md) to [0152](decisions/0152-memory-view.md) |
| [Feedback](research/feedback/README.md): rating results and turning it into memory or changes safely | [ADR 0126](decisions/0126-feedback-on-task-results.md) |
| [Software architecture](research/software-architecture/README.md): how to organise the server's own code | [ADR 0128](decisions/0128-feature-modules-tool-call-chain.md), then [ADR 0142](decisions/0142-full-hexagonal.md) |
| [Adaptive architecture](research/adaptive-architecture/README.md): architecture sized to the project (small stays simple, structured follows conventions, messy is restructured step by step), and the components it needs | [ADR 0127](decisions/0127-shared-skills-architecture-fit.md) (phase 1) |
| [Agent packages](research/agent-packages/README.md): agents that bring code, hooks and rules | [ADR 0081](decisions/0081-runner-registry.md) to [0085](decisions/0085-agent-events-shared-code.md) |
| [Development agents](research/dev-agents/README.md): the roster for everyday development | [ADR 0076](decisions/0076-dev-agent-roster.md) |
| [Project plugins](research/project-plugins/README.md) and [the plugin onboarder](research/plugin-onboarder/README.md): agents that live in another repo, and setting them up | [ADR 0154](decisions/0154-project-plugins.md), [ADR 0160](decisions/0160-plugin-onboarder-agent.md) |
| [Evals](research/evals/README.md): measuring agents and teams, with the first real reviews and the labeller benchmark | [ADR 0162](decisions/0162-evals.md), [ADR 0180](decisions/0180-evals-automatic-labelling.md) |
| [Antigravity CLI](research/antigravity-cli/README.md): what `agy` really does, from probes | [ADR 0181](decisions/0181-antigravity-cli-runner.md) |
| [Storage](research/storage/README.md): six ways to store the agents database, measured; recommends dropping `decision.detail` | none yet; see [ADR 0153](decisions/0153-gate-decision-traces.md) for the trace cap |
