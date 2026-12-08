# Agent definition: from markdown files to agent packages

Status: proposal, 2026-12-08. Phase 1 ([ADR 0081](../../decisions/0081-runner-registry.md)), phase 2 ([ADR 0082](../../decisions/0082-agent-code-tools.md)) , phase 3 ([ADR 0083](../../decisions/0083-agent-rules-restrict-only.md)) and phase 4 ([ADR 0084](../../decisions/0084-agent-code-hooks-runner.md): `context`, `afterTurn`, `runner: code` with `run(turn)`; no `beforeTurn`) are built, and phase 5 ([ADR 0085](../../decisions/0085-agent-events-shared-code.md)): per-agent `events.json`; `shared/` is plain imports, shared skills deferred. The dev agents use rules, code tools and an event since [ADR 0086](../../decisions/0086-dev-agents-use-packages.md). Phase 3 differs from the sketch below in one point: a broken rules file denies only its agent, but that agent's turn check still pauses the queue. Each phase gets its own ADR when it is picked up. The research behind adding agents is in [agent-definition](../agent-definition/README.md).

## Question

Today an agent is a folder of markdown: `agent.md` (frontmatter + prompt), `memory/`, and for SDK agents `subagents/*.md` and `skills/*/SKILL.md`. Everything else an agent *does* (how it is spawned, which tools it has, what the gate decides, what goes into its context) is global code that branches on frontmatter values. How much of that should an agent folder be able to bring with it, including code and Prolog?

## What is per agent today

| Concern | Where it lives | Per agent? | How |
| --- | --- | --- | --- |
| Identity, description | `agent.md` frontmatter | yes | `name`, `description` |
| System prompt | `agent.md` body | yes | markdown |
| Memory | `memory/MEMORY.md` | yes | appended by `remember` |
| Subagents | `subagents/*.md` | yes (sdk only) | Claude Code format, `src/subagent-files.ts` |
| Skills | `skills/*/SKILL.md` | yes (sdk only) | loaded as a local plugin (ADR 0078) |
| Knowledge | `knowledge/` | humans only | never loaded |
| Model choice | frontmatter `model`, `tags`, `effort` | yes | value only |
| Permissions | frontmatter `can_message`, `bash`, `web`, `subagents`, `workspace(s)`, `accepts_tasks_from` | yes | become Prolog **facts** (`src/prolog/facts.ts`) |
| Budgets, concurrency | `max_budget_usd`, `max_concurrent_tasks`, `kind` | yes | value only |

## What is global and fixed (the gaps)

1. **How the agent is spawned.** `route` picks one of two runners hard-wired in `src/cli/stack.ts` (`provider` → native loop, `claude-code` → `ClaudeRunnerSwitch` → `cli` or `sdk`). An agent cannot bring its own runner (a different CLI, a script, a Python process, another SDK). `src/dispatcher.ts:172` fails with `no runner for route` for anything else.
2. **Tools.** Native agents all get the same `TOOL_SPECS` (`src/tools.ts`): `send_message`, `remember`, `ask_human`, task tools. There is no way to give one agent an extra tool. Claude agents get only the `agentbus` MCP server; `mcpServers` and `strictMcpConfig` are fixed in `src/claude/sdk-runner.ts` and `src/claude/args.ts`.
3. **Rules.** `rules/*.pl` is one global gate. Per-agent policy exists only as facts generated from frontmatter, so any policy that is not one of the ~10 known fields needs a change to `gate.pl` that every agent shares. `read_only_tool/1` and `web_tool/1` are global lists. The target layout in `docs/architecture.md` lists `rules/*.pl` per agent; it was never built.
4. **Context.** `src/context.ts` builds the same context for every native agent: prompt + runtime block + memory + last 20 messages. No per-agent layer (a knowledge index, a retrieved doc, a different history size).
5. **Lifecycle.** No per-agent hook before or after a turn (validate a result, post-process output, notify, write files).
6. **Outside events.** Schedules and webhooks are global in `config/`; `events.yaml` per agent (target layout) is not built.
7. **Config parsing.** `src/frontmatter.ts` (314 lines) checks each key by hand, and cross-field checks are in `Agent.load()` (`route: claude-code` needs a workspace, skills need `runner: sdk`, ...). Fields for one runner (`bash`, `web`, `effort`, `skills`, `subagents`) sit flat beside fields for another (`tags`), and `AgentSpec` carries all of them. Adding a runner means touching the parser, the spec, the loader and every consumer.

## Proposal: an agent is a package

Keep markdown as the default (most agents stay one `agent.md`), and let a folder optionally add code and rules. The target layout becomes:

```
agents/<id>/
  agent.md            # frontmatter = config, body = system prompt (unchanged)
  agent.ts            # optional: code — tools, runner, hooks, context (new)
  rules/*.pl          # optional: this agent's extra rules, restrict-only (new)
  memory/  subagents/  skills/  knowledge/   # unchanged
```

### 1. Runner registry (refactor, no new behaviour)

Replace `route` + `runner` with one registry keyed by runner name: `native`, `claude-cli`, `claude-sdk` built in; `route`/`runner` keep working as aliases. Each runner owns:

- a **config schema** for its own fields (moves `bash`, `web`, `effort`, `skills`, `subagents` checks out of `frontmatter.ts` and `Agent.load()`),
- its **gate facts** (what `agentFacts` emits for it),
- `deliver()` as today.

`AgentSpec` becomes common fields + `runnerConfig` validated by the runner. This is the base the other phases build on, and shrinks `frontmatter.ts`.

### 2. `agent.ts`: custom tools

```ts
import { defineAgent, tool } from "../../src/sdk/agent.ts";

export default defineAgent({
  tools: [
    tool({
      name: "lookup_ticket",
      description: "Read a ticket by id",
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      risky: false,                    // tainted threads ask before risky tools
      run: async ({ id }, ctx) => ...,  // ctx: agent id, thread, workdir, store (read-only)
    }),
  ],
});
```

- Native agents: added to `TOOL_SPECS` for that agent; `runTool` dispatches to `run`.
- Claude agents: served from the agent's own agentbus endpoint (`/mcp` already knows the turn's agent), so no new MCP server.
- Every call goes through the gate as `tool(Name, custom(Risky))`; `gate.pl` gets one rule `custom_tool/1` allowing the agent's own declared tools (fact `own_tool(Agent, Name)`), and nothing else. Default deny stays.

### 3. `rules/*.pl` per agent: restrict-only

An agent's rules can make a decision **stricter, never looser**: allow → ask, allow → deny, ask → deny. That keeps the global gate the single source of what is possible and keeps fail-closed.

- Each agent's files are consulted into a Prolog module `agent_<id>` (no clause clashes between agents).
- They define `restrict(Action, Decision, Rule)`; `decide/4` calls it after `decide_rule/4` and keeps the stricter result, with the rule name prefixed by the agent (`coder:no_push/0`).
- A file that does not load pauses only that agent (`rules_error`), not the whole gate.
- `rules/` stays read-only to agents: the gate denies edits under `agents/<id>/rules/` and `agents/<id>/agent.ts` (today edits are limited to the workdir, which is not the repo for any current agent, but this makes it explicit).

Example: `agents/coder/rules/git.pl`
```prolog
restrict(tool(_, bash(_, Cmd)), deny, no_push) :- sub_atom(Cmd, 0, _, _, 'git push').
restrict(create_task(_, _), ask, ask_before_delegating).
```

### 4. `agent.ts`: hooks, context, custom runner ("code to spawn the agent")

```ts
export default defineAgent({
  context: (base, ctx) => [...base, { role: "system", content: index(ctx.dir) }],
  beforeTurn: async (msg, ctx) => {},          // may return { skip: "reason" }
  afterTurn: async (result, ctx) => {},        // read-only view of what committed
  runner: {                                    // a runner of its own
    name: "aider",
    deliver: async (message, ctx) => { /* spawn a process, stream events, commit via ctx */ },
  },
});
```

A custom runner gets the same `ctx` the built-in ones use (gate, store commit, events, worktree), so its actions are gated and its turns show on the page like any other. This is the largest phase and the one to do last.

### 5. Later

`events.yaml` per agent (moves the agent's schedules and webhooks into its folder) and `shared/` (common tools, rules, skills overridden per agent), as already planned in `docs/architecture.md`.

## Constraints to keep

- **Re-read on every turn.** `agent.ts` is imported with a cache-busting query (`?v=<mtime>`) so edits apply next turn, like `agent.md`. Node keeps old module copies; acceptable for a local tool, noted in the ADR.
- **Code is trusted like `src/`.** `agent.ts` runs in the server process. It is versioned, reviewed, and never writable by agents. Rules stay the authority on what an agent may do; code adds capability only through the gate.
- **A broken file breaks only its agent**, as a broken `agent.md` does today.
- **`test/agents-folder.test.ts`** also type-checks and loads every `agent.ts` and consults every `rules/*.pl`.
- **One ADR per phase**, and `docs/guides/adding-an-agent.md` + the `add-agent` skill updated with each.

## Suggested order

| Phase | What | Size | Value |
| --- | --- | --- | --- |
| 1 | Runner registry + per-runner config schema | medium, internal | makes 2–4 cheap; smaller `frontmatter.ts` |
| 2 | `agent.ts` custom tools | medium | most asked-for capability |
| 3 | Per-agent `rules/*.pl`, restrict-only | small–medium | policy without touching `gate.pl` |
| 4 | Hooks, context, custom runner | large | full "code spawns the agent" |
| 5 | `events.yaml`, `shared/` | small each | tidy-up |

## Open questions

1. Should agent rules also be able to **grant** (loosen), with the global gate keeping only hard limits (hop/turn/budget/default for Bash compound commands)? Proposed: no, restrict-only.
2. Runner-specific fields: keep them flat in the frontmatter (compatible) or nest them (`claude: { effort, bash, web }`)? Proposed: flat, validated by the runner's schema; nesting later if it gets crowded.
3. Should `agent.ts` be able to replace `agent.md` entirely (config + prompt in TS)? Proposed: no; `agent.md` stays the required, human-editable entry point, `agent.ts` only adds.
