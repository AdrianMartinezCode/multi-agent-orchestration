# How should a markdown-folder multi-agent system define workflows with routers?

As of December 2026. For the engineers building the TypeScript orchestration system (agents as markdown folders, Prolog gate, skills, teams with a lead).

## Summary
Across 2025–2026 practice, two layers keep appearing, and they answer different needs. File-based systems (Anthropic Agent Skills, Claude Code skills/subagents, AGENTS.md, spec-kit, BMAD) use markdown to decide *what the model reads*. They route mostly by letting the model match the request against short frontmatter `description` fields, and they load file bodies only when needed ("progressive disclosure"). [1] Engine frameworks (LangGraph, CrewAI Flows, Temporal, Inngest, AWS Step Functions) decide *what runs next and what survives a crash*: typed state, per-step checkpoints, retries, and pauses for human approval. Anthropic advises starting with the simplest solution and adding complexity only when needed, and OpenAI calls code orchestration "more deterministic and predictable" than LLM orchestration. [14][16] Anthropic's own long-running-agent work shows typical failures when an LLM drives a long procedure alone: it stops early, leaves work half-done, and marks steps done without testing them. [2] The recommended design is a hybrid. Workflows are markdown folders whose frontmatter is the single source of truth. The router index is generated from that frontmatter, not hand-written. A small deterministic engine owns step state, retries, idempotency and approval gates. The LLM (an agent, or the team lead dispatching to members) executes each step from its markdown instructions.

## 1. How file-based systems define workflows today

**Anthropic Agent Skills.** A skill is a folder with a `SKILL.md` whose YAML frontmatter needs `name` (max 64 characters, lowercase letters, numbers and hyphens) and `description` (max 1,024 characters). [1] Loading happens in three levels:
- Level 1: name and description, about 100 tokens per skill, always in the system prompt. [1]
- Level 2: the SKILL.md body, loaded when the skill triggers, under about 5k tokens. [1]
- Level 3: bundled files and scripts, read only when referenced. When a script runs, only its output enters context. [1]

Anthropic's best practices give several rules that carry over to a router design:
- Keep SKILL.md under 500 lines. [3]
- Keep references one level deep, because with nested references Claude may read files only partially (for example with `head -100`). [3]
- Add a table of contents to reference files over 100 lines. [3]
- Express workflows as copyable checklists with validation feedback loops (validate → fix → repeat). [3]
- For batch or destructive work, use "plan-validate-execute": the model writes an intermediate plan file that can be checked by a machine before anything runs. [3]

**Claude Code skills, commands and subagents.** Claude Code merged slash commands into skills. Files in `.claude/commands/` accept the same frontmatter as skills, except `name` and `paths`. [4] The optional fields include: [4]
- `description` and `when_to_use`
- `argument-hint` and `arguments`
- `disable-model-invocation` and `user-invocable`
- `allowed-tools` and `disallowed-tools`
- `model` and `effort`
- `context: fork` with `agent`
- `hooks`
- `paths`: globs that limit when the skill activates

Unknown fields are silently ignored. [4] Invocation is controlled per file:
- `disable-model-invocation: true` makes a skill user-only and removes its description from context. The docs suggest this for side-effect workflows such as `/deploy`. [4]
- `user-invocable: false` makes a skill model-only, for background knowledge. [4]

Subagents are markdown files whose body becomes the system prompt. They need `name` and `description`, and a file missing either, or with frontmatter that fails to parse, is skipped entirely. [5] Their optional fields include `tools`, `model`, `permissionMode`, `maxTurns`, `skills`, `memory`, `isolation: worktree` and more. [5]

**AGENTS.md.** Plain markdown with no required fields or headings. The file nearest the edited file wins, explicit chat instructions override every AGENTS.md, and monorepos place one per subproject. [6]

**GitHub spec-kit.** A fixed chain of user-invoked commands: constitution (project principles, set once), specify (what and why), plan (technical approach), tasks, implement, and converge (repeat until "Converged"). [7] State and templates live under `.specify/`: `memory`, `templates`, `presets` and `workflows`. [7] Presets or project-local files can override templates. [7] "Integrations" expose the same commands to each coding agent in its own syntax. [7] This suggests that spec-kit routes by explicit command order, with the artifact on disk serving as the handoff between steps (an inference: the command definition files were not read).

**BMAD Method.** The current BMAD is built on the open Agent Skills format:
- Modules live under `skills/`, and installed files go in `_bmad/`. [8]
- Outputs go to `_bmad-output/`, and overrides to `_bmad/custom/`. [8]
- A coordinator agent (`bmad`) recommends next steps and runs skills on request. [9]
- Six specialist agents (analyst, PM, PO, UX, architect, dev) "recommend capabilities as needed rather than loading dozens of single-purpose skills". [9]
- A "Find Your Starting Point" table maps the user's situation to the entry skill. [9]

**Cursor rules.** The official rules page could not be read, so its rule fields and modes are not verified here (see "Confidence and gaps"). A single, unresolved forum report describes a glob-scoped rule that did not apply when the agent edited matching files. [10]

**What works and what fails.** Anthropic's engineering post names these failure modes:
- A vague name or description keeps a skill from triggering, or makes it trigger wrongly. [11]
- A bloated SKILL.md wastes context, and scenario details get overlooked. [11]
- Untrusted skills are a security risk. [11]

Its remedies are to build evaluations first, monitor real usage, and split large files into referenced files. [11] Best practices also recommend testing a skill with Haiku, Sonnet and Opus, because smaller models may need more detail. [3]

## 2. Routers: how the model gets to the right file

The sources show four routing mechanisms, often used together:

1. **Description matching by the model.** The runtime injects a listing of every skill's name and description, and the model chooses. [1] Anthropic says the description "is what Claude matches your request against", so it must say both what the skill does and when to use it. [1] Descriptions should be written in the third person, because first or second person "can cause discovery problems". [3] Claude may choose among "potentially 100+" skills from descriptions alone. [3] Subagent delegation works the same way: "the description is the main signal", and phrases like "use proactively" encourage automatic delegation. [5]
2. **Hand-written index inside a skill.** SKILL.md acts as a table of contents that points to domain files, with conditional sections such as "Creating new content? → Creation workflow". [3] For big workflows the advice is to "push them into separate files and tell Claude to read the appropriate file". [3]
3. **Deterministic routing.** Examples include path globs (Claude Code `paths`), nearest-file precedence (AGENTS.md), explicit commands (spec-kit, `disable-model-invocation`), and code routing functions over state (LangGraph conditional edges, CrewAI `@router` labels). [4][6][7][12][13]
4. **LLM classifier inside a deterministic router.** Anthropic's routing pattern allows the classifier to be either an LLM or a traditional classifier, and says routing works when categories are distinct and classification is reliable. [14] CrewAI's `@human_feedback` uses an LLM to map free-text feedback onto one of the declared outcomes, which then fires a deterministic listener. [13] In the OpenAI Agents SDK, handoffs are exposed to the model as tools (`transfer_to_<agent>`), and code picks the destination only through a custom Handoff. [15]

**Keeping routers maintainable.** No source gives explicit guidance on generated versus hand-written routers. The closest evidence is that Claude Code and Skills build their listing automatically from frontmatter at runtime, and that hand-written indexes appear only inside a single skill. [1][3] Cost limits matter as listings grow:
- Claude Code truncates description plus `when_to_use` at 1,536 characters in the listing. [4]
- The listing costs context on every turn. [4]
- Claude Code warns at startup when combined subagent descriptions exceed 15,000 tokens. [5]

This suggests (our inference, from the findings above) that a router which changes whenever a workflow is added should be **generated** from each workflow's frontmatter, with a short hand-written section kept only for disambiguation notes.

## 3. Agent-driven vs engine-driven execution

Anthropic defines *workflows* as LLMs and tools orchestrated through predefined code paths, and *agents* as LLMs that dynamically direct their own process. [14] It recommends the simplest solution that works. [14] It warns that autonomous agents carry higher cost and compounding errors, and it recommends guardrails and stopping conditions such as a maximum iteration count. [14] OpenAI's Agents SDK says LLM orchestration suits open-ended tasks, while code orchestration is "more deterministic and predictable" on speed, cost and performance. It supports hybrids. [16] CrewAI makes the hybrid explicit: a Flow is the deterministic outer layer, and a Crew (the LLM-driven unit) runs inside one Flow method. [13] LangChain lists a "custom workflow" pattern that mixes deterministic and agentic steps. [17]

**Evidence on LLM-alone reliability.** Anthropic's harness post names four failure modes in long tasks: [2]
- trying to do too much at once and running out of context;
- leaving work half-implemented and undocumented;
- declaring the job done too early;
- marking features complete without end-to-end testing.

The fixes are all external state: [2]
- a JSON feature list where every item starts failing and the agent may only change its status (JSON was less likely than Markdown to be overwritten inappropriately);
- a progress file plus git commits;
- an init script and an end-to-end check at the start of each session.

Chroma's context-rot study of 18 models found that performance degrades as input length grows, even on simple tasks. [18] METR's 50% time horizon has doubled about every 7 months since 2019, and was about 50 minutes for Claude 3.7 Sonnet in early 2025. [19] That is still only 50% success at the horizon. [19] None of these sources measures per-step error on markdown procedures, so this evidence is indirect.

**Checkpoints, resume and approval gates (the engine side):**
- **LangGraph** persists a thread's state as checkpoints keyed by `thread_id`. [20] In-memory savers lose state on restart, so production should use Postgres. [20] `interrupt()` pauses and waits indefinitely, and `Command(resume=...)` continues. [21] On resume the *whole node restarts from the beginning*, so side effects before the interrupt must be idempotent. [21]
- **CrewAI** `@persist` snapshots state (SQLite by default), and runs can resume by id or fork from a saved state. [13]
- **Inngest** makes every LLM call and tool call its own `step.run()`, and completed steps "return their saved results instead of running again". [22] Human approval is `step.waitForEvent()` with a match key and a timeout; the run holds no worker while it waits, and it must handle approved, rejected and timeout outcomes. [22]
- **AWS Step Functions** `.waitForTaskToken` pauses a task until an external call returns success or failure, with human approval as a documented use case. [23]
- **Anthropic's multi-agent research system** has its lead save its plan to memory so the plan survives context truncation. [24] The system resumes from the point of error and pairs adaptive agents with deterministic safeguards such as retries and checkpoints. [24]

**Trade-off in one line (our synthesis):** agent-driven execution is flexible and cheap to author but weak at "did step 4 really finish?". Engine-driven execution is reliable and resumable but needs explicit contracts. The hybrid keeps the LLM inside steps and lets the engine own the transitions.

## 4. Composition: nesting, contracts, artifacts, versioning

- **Contracts.** LangGraph graphs take a state schema, and input and output schemas can be narrowed, which gives an enforceable I/O contract per node or graph. [12] Each key can have a reducer that merges parallel writes. [12] CrewAI Flow state can be a Pydantic model. [13] OpenAI handoffs carry an `input_type` schema for model-written metadata (reason, priority), but application state belongs in the shared context, and `input_filter` controls what history the next agent sees. [15]
- **Nesting.** A LangGraph subgraph that shares state keys with its parent can be added directly as a node. [25] One with a different schema runs inside a wrapper node that maps state in and out. [25] A subgraph's checkpointing can be per invocation (the default), per thread, or off; with it off, a crash reruns the subgraph from the start. [25] LangGraph `Send` handles fan-out decided at runtime (map-reduce). [12]
- **Artifacts as handoff.** BMAD writes its outputs to `_bmad-output/`. [8] spec-kit writes outputs under `.specify/` (for example `.specify/bugs/<slug>/`). [7] That later steps read these artifacts is our inference; the command files were not read.
- **Overrides and versioning.** spec-kit templates can be overridden by presets or local files, and its generated skills carry a version stamp. [7] BMAD keeps user overrides in `_bmad/custom/`. [8] Anthropic runs "rainbow deployments" because agents are always mid-process when an update ships. [24] This suggests that a running workflow instance should stay pinned to the workflow version it started with.

## 5. Attaching workflows to an agent vs a team

No source documents attaching a workflow per team versus per agent. The closest primary patterns:
- **OpenAI: agents-as-tools vs handoffs.** With agents-as-tools, the manager keeps the conversation and owns the final answer. With a handoff, the specialist "becomes the active agent for the rest of the turn". The two combine: a triage agent hands off to a specialist, which uses other agents as tools. [16]
- **Anthropic research system: lead plus subagents.** A lead plans and dispatches. [24] Each delegation needs an objective, an output format, guidance on tools and sources, and clear boundaries. [24] Early versions over-delegated (50 subagents for simple queries). [24] Multi-agent runs used about 15× the tokens of chat and suit poorly the domains with many dependencies between agents. [24]
- **LangChain: single agent first.** Its docs recommend starting with one agent, and treat "deciding what information each agent sees" as the central design concern. [17] For most handoffs they prefer single-agent middleware over multiple subgraphs. [26]
- **BMAD: coordinator plus specialists.** A coordinator agent routes to specialist agents. [9]

This suggests (our inference) that a team-attached workflow should have its router owned by the team lead. Each step names a role, the lead dispatches the step as a delegation with the four fields above, and per-step artifacts carry the handoff. An agent-attached workflow is routed by the agent itself.

## 6. Long-running media pipelines and ops workflows

- **Idempotency is the engine's job.** Temporal says an Activity "may be executed multiple times" under retries but is observed as completed once. [27] It recommends idempotent activities and says the Workflow Run ID plus Activity ID can be used as an idempotency key. [27] For TTS writes, video uploads or deploys, this suggests each side effect needs a stable key (for example run, step and item).
- **Timeouts, heartbeats and retries.** Temporal activities should complete within a few minutes or send heartbeats. [27] Retries should come from retry policies, not from hand-written loops inside the activity. [27] Inngest uses `NonRetriableError` to stop retries. [22]
- **Batch fan-out.** Step Functions Distributed Map runs one child execution per item, each with its own history. [28] `ToleratedFailurePercentage` defaults to 0, so any single child failure fails the whole run. Concurrency, batching and result-writing are configurable. [28] A per-chapter TTS step or a per-video upload step needs the same knobs: a concurrency limit, a failure tolerance, and per-item results.
- **External jobs.** Step Functions has three integration patterns: request-response, `.sync` (start a job and wait) and callback with a task token. [23] Aborting a `.sync` task may leave the downstream job running. [23]
- **Ops and monitoring.** Only weak sources were found (blog and vendor snippets). They describe markdown runbooks with read-only diagnostics, an approval gate before remediation, and mandatory verification afterwards. [29] Treat this as unverified practice.

## 7. Framework comparison

| System | Definition format | Routing | State / resume | Human gate | Composition |
|---|---|---|---|---|---|
| Anthropic Agent Skills | Folder + SKILL.md (name, description) + bundled files | Model matches description; in-skill index file | None built in (files on disk) | not found | One level of referenced files |
| Claude Code skills/commands/subagents | Markdown + frontmatter (description, when_to_use, paths, allowed-tools, model, context: fork…) | Description listing; `paths` globs; explicit `/name`; `disable-model-invocation` | Not an engine; skills re-attached after compaction | not found | Skill can fork into a subagent; subagent can preload skills |
| AGENTS.md | Plain markdown, no fields | Nearest file in the directory tree wins | none | none | Nesting by directory |
| Cursor rules (unverified) | `.mdc` rule files (fields not verified) | not verified | none found | none found | not found |
| spec-kit | Commands + templates in `.specify/` | Explicit command order | Artifacts on disk | Converge loop run by the user | Presets/overrides; integrations per agent |
| BMAD | Agent Skills modules | Coordinator agent + starting-point table | Outputs in `_bmad-output/` | not found | Modules; `_bmad/custom/` overrides |
| LangGraph | Code: StateGraph, typed state | Conditional edges (code or LLM value); Command; Send | Checkpointer per thread_id | `interrupt()` + resume | Subgraphs (shared keys or wrapper) |
| CrewAI Flows | Code: @start/@listen/@router | Router labels; LLM maps feedback to outcome | @persist, resume, fork | @human_feedback | Crews inside Flow methods |
| OpenAI Agents SDK | Code: agents with instructions/tools/handoffs | Handoffs as LLM tools; code orchestration | not covered in the pages read | not covered in the pages read | Agents-as-tools; handoffs |
| Temporal / Inngest / Step Functions | Code or JSON state machine | Deterministic | Event history / step results replayed | Signals / waitForEvent / task token | Child workflows; Map fan-out |

## 8. Recommended design for this system

This section is our synthesis. Each choice names the findings it rests on.

**Execution model: hybrid, engine-owned transitions.** A small TypeScript engine reads the workflow folder, keeps a step-state file per run, and asks the LLM to execute one step at a time from that step's markdown. This follows the guidance above (start simple and deterministic, add autonomy where needed) and Anthropic's harness fixes (external, structured state the model can only update by status). Let a step be `mode: agent` (the LLM may loop and use tools freely inside it) or `mode: tool` (the engine runs a script directly, as Level-3 skill scripts do). Keep "agent-only" workflows (a router plus markdown, no engine) for short, low-risk procedures.

**Folder layout (proposal):**
```
workflows/
  release-to-prod/
    WORKFLOW.md          # frontmatter + overview; body < 500 lines
    ROUTER.md            # GENERATED from children's frontmatter; do not edit
    steps/
      01-plan.md
      02-build.md
      03-verify.md
      04-approve.md      # gate step
      05-deploy.md
    workflows/           # nested sub-workflows (same shape)
    protocols/ filters/  # shared reference files, linked one level deep
    scripts/             # deterministic tools (mode: tool)
    templates/
runs/<workflow>/<run-id>/
  state.json             # engine-owned: step status, attempts, idempotency keys, version
  artifacts/<step-id>/   # per-step outputs; inputs referenced by path
  progress.md            # human/LLM-readable log
```
Agents and teams attach a workflow by reference, for example `workflows: [release-to-prod@2]` in `agent.md` or in the team file. Keep shared steps in a top-level `workflows/_shared/` and reference them, so they are not copied.

**WORKFLOW.md frontmatter (proposal):**
```yaml
name: release-to-prod            # kebab-case, ≤64 chars (Agent Skills rule)
version: 2
description: >                   # third person, what + when, ≤1,024 chars, key trigger first
  Releases a tagged build to production. Use when the user asks to ship, deploy or release.
triggers: ["deploy", "release", "ship to prod"]   # optional hints for the generated router
invocation: model | user | both  # mirrors disable-model-invocation / user-invocable
owner: team-lead | <agent>       # who runs the router
inputs:  { tag: string, env: { enum: [staging, prod] } }
outputs: { release_url: string }
entry: steps/01-plan.md
```

**Step frontmatter (proposal):**
```yaml
id: deploy
needs: [verify, approve]          # DAG edges; the engine enforces them
role: devops                      # team member or agent; the lead dispatches
mode: agent | tool
inputs:  { build: artifacts/build/manifest.json }
outputs: { schema: { release_url: string } }   # validated before marking done
side_effects: true
idempotency_key: "{run}:{step}:{item}"
retry: { max: 3, backoff: exponential }
timeout: 30m
foreach: artifacts/split/chapters.json         # batch fan-out (TTS, uploads)
concurrency: 4
tolerated_failures: 0
gate: none | human                # human = pause until approval event, with timeout
```

**Router format.** Generate `ROUTER.md` at every level from the children's frontmatter. Use one line per entry: name, description, triggers, path. Add a fixed instruction: "pick one entry and read only that file". A changed router then costs only a regeneration, and the description text stays the single source of truth (inference from the Claude Code listing behaviour). Hide `invocation: user` workflows from the model-facing router, as Claude Code does. Inside a running workflow, prefer deterministic routing by the engine (`needs`, `when:` conditions on state). Use an LLM classifier only for open-ended entry selection or for mapping a free-text human answer onto declared outcomes, as CrewAI does.

**Gates and the Prolog layer.** Approval steps pause the run with a timeout and handle approved, rejected and timeout outcomes (Inngest, Step Functions). The existing Prolog gate is a natural place for engine-level policy, such as "side_effects steps require `gate: human` in prod". That is our suggestion, not sourced.

## Pitfalls
- **Weak descriptions:** a vague or first-person description means the router never picks the workflow, or picks it wrongly. [11][3]
- **Listing bloat:** every entry in a model-facing router costs context on every turn. Claude Code truncates long descriptions and warns at 15,000 tokens of subagent descriptions. [4][5]
- **Deep reference chains:** nesting more than one level deep leads to partial reads. [3] Keep each router pointing at most one level down, and let nested workflows have their own router.
- **Silently ignored frontmatter:** misspelled frontmatter fields are ignored without warning, and a subagent with a broken header is skipped. [4][5] Validate every workflow file against a schema at load time.
- **Trusting the LLM's "done":** models declare completion early and skip end-to-end tests. [2] Have the engine verify output schemas and artifacts before marking a step done.
- **Non-idempotent side effects on resume:** LangGraph reruns the whole node, and Temporal activities can run more than once. [21][27] Uploads and deploys need idempotency keys.
- **Zero-tolerance batch defaults:** in Step Functions, one failed child fails the whole Map run unless a failure tolerance is set. [28]
- **Over-delegation and token cost:** multi-agent runs used about 15× the tokens of chat, and early Anthropic versions spawned 50 subagents for simple queries. [24]
- **Rubber-stamp approvals:** a vendor (PagerDuty) warns that approval prompts can become routine. This is a weak source. [30]

## Open questions
- Should workflow runs reuse an existing durable engine (Temporal, Inngest, Restate) or a lightweight local `state.json`? For a single-user local system, the Anthropic harness pattern suggests a file may be enough. This was not tested.
- How accurately does description-based routing scale past roughly 100 entries? No quantitative source was found.
- How should a running instance behave when its workflow version changes mid-run? We propose pinning each run to its starting version, but this is untested.
- How should cost limits pass from a workflow down to its steps and the workers they spawn?

## Where sources disagree
- **Description limits:** the Agent Skills docs cap `description` at 1,024 characters, while Claude Code truncates description plus `when_to_use` at 1,536. [1][4] These are different surfaces. Design to 1,024.
- **Cost of many skills:** the Skills overview presents many installed skills as cheap (about 100 tokens each), while Claude Code's docs warn about per-turn listing cost and large description totals. [1][4][5] We lean to the Claude Code view, because it describes the real budgets.
- **Simple or multi-agent:** Anthropic advises the simplest solution [14] and LangChain advises starting with a single agent [17], yet Anthropic's research system shows multi-agent wins on breadth-heavy tasks at a high token cost. [24] These are consistent: the choice depends on the task.

## Confidence and gaps
- **Hybrid execution with engine-owned state, checkpoints, idempotency and gates:** high. Several primary sources agree (Anthropic, OpenAI, LangGraph, CrewAI, Temporal, Inngest, AWS).
- **Description-based routing and progressive disclosure for file-based workflows:** high. Anthropic primary docs, plus Claude Code docs.
- **Generated routers from frontmatter:** medium. This is an inference; no source compares generated and hand-written routers directly.
- **Agent vs team attachment:** low-medium. No source covers it directly; the recommendation is inferred from handoff patterns.
- **Not found:**
  - the official Cursor rules docs. An unverified search summary describes `.mdc` rules with `description`, `globs` and `alwaysApply`, mapped to Always, Auto Attached, Agent Requested and Manual modes; this was not checked against Cursor's page;
  - Claude Code plugin manifest details;
  - CrewAI YAML configuration;
  - Restate and DBOS primary docs;
  - quantitative routing accuracy;
  - primary sources on ops and monitoring agents.
- **Single-source claims:**
  - the BMAD structure (its own docs);
  - the spec-kit command chain (its README);
  - JSON holding up better than Markdown as model-updated state (Anthropic harness post);
  - the 15× token figure (Anthropic).
- **Re-checked:** five sentences were narrowed after the first citation check. A second check found all five supported, mostly against the workers' findings notes rather than fresh page reads.

## Sources
1. https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview
2. https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
3. https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
4. https://code.claude.com/docs/en/slash-commands
5. https://code.claude.com/docs/en/sub-agents
6. https://agents.md
7. https://github.com/github/spec-kit
8. https://github.com/bmad-code-org/BMAD-METHOD
9. https://docs.bmad-method.org/
10. https://forum.cursor.com/t/glob-pattern-rules-are-never-respected-by-agent/160133
11. https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
12. https://docs.langchain.com/oss/python/langgraph/graph-api
13. https://docs.crewai.com/en/concepts/flows
14. https://www.anthropic.com/engineering/building-effective-agents
15. https://openai.github.io/openai-agents-python/handoffs/
16. https://openai.github.io/openai-agents-python/multi_agent/
17. https://docs.langchain.com/oss/python/langchain/multi-agent
18. https://www.trychroma.com/research/context-rot
19. https://arxiv.org/abs/2503.14499
20. https://docs.langchain.com/oss/python/langgraph/persistence
21. https://docs.langchain.com/oss/python/langgraph/interrupts
22. https://www.inngest.com/docs/learn/durable-agents
23. https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html
24. https://www.anthropic.com/engineering/multi-agent-research-system
25. https://docs.langchain.com/oss/python/langgraph/use-subgraphs
26. https://docs.langchain.com/oss/python/langchain/multi-agent/handoffs
27. https://docs.temporal.io/activity-definition
28. https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html
29. https://dev.to/devtocash/ai-runbook-automation-turn-markdown-runbooks-into-safe-agent-tools-17gh
30. https://pagerduty.com/eng/the-sre-agent-playbook
