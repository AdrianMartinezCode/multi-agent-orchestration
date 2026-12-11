# 0132. Feature context, CLI flags and agent view slots from the memory move

- Status: accepted
- Date: 2026-12-11

## Context

Phase 3 of the feature modules plan moved scoped memory (ADR 0125) into `src/features/memory/` as one `defineFeature`, registered before `feedback`, which now `dependsOn: ["memory"]` because its curator writes notes with the memory code. Three hubs named memory in ways the contract of ADR 0128 and ADR 0130 had no slot for: the `## Memory` section of the prompt, the global `--memory`, `--agent` and `--dry-run` options of `pnpm cli memory`, and the `memory` key of `GET /api/agents/:id`. `test/features/memory-golden.json`, recorded from the code before the move, checks that behaviour is unchanged.

## Decision

The contract gains three slots.

- **Context.** `Feature.context(spec, turn)` returns a whole section of the agent's context, heading included, or `""`. `turn` is `{ memoryRoot, store, thread }`; `store` and `thread` are null at load, when no turn exists yet (memory then shows role notes only). `src/features/context.ts` joins the features' non-empty sections in registry order (`featureContext`), and `withTurnContext` rebuilds them for a turn in the native loop and both Claude runners. `AgentSpec.memory` becomes `AgentSpec.featureContext`, printed at the same place in the system message (after workflows, before `## Context`), so the prompt is byte-identical.
- **CLI flags.** `CliCommand.run` gets `flags`, the parsed global options, besides `json`. `pnpm cli memory [import]` is the memory feature's command and reads `--memory`, `--agent` and `--dry-run` from it. The usage text is now `usage()`, a function: as a top-level constant it read the registry at module load (the hazard ADR 0130 names).
- **Agent view.** `Feature.agentView(agent)` returns keys for `GET /api/agents/:id`, like `ExternalPart.taskView` for `get_task`. The route spreads every feature's view at the position `memory` had, so the body and its key order are unchanged; core's `AgentDetails` carries feature views as an index signature, and the page's `web/src/wire.ts` adds the memory view type.

`remember`, `recall` and `forget` are `MEMORY_TOOLS` in the registry, with term `[remember | recall | forget, Scope]` as before. **Tool order changes**: memory tools now come after the built-in tools (`send_message`, `ask_human`, the task tools, `read_workflow`) and before feedback's, in `agentToolSpecs` and on agentbus `tools/list`. Names, descriptions and schemas are unchanged; the golden tests check those lists without order.

**Usage text order changes**: the `memory [<agent>] [--json]` and `memory import …` lines of `pnpm cli --help` and every usage error now come from the memory feature's `CliCommand.usage`, which `featureUsage()` appends after the `plan <task_id>` line in registry order, so they sit between `plan` and the feedback lines instead of after `worktrees [--prune]`. Their text is unchanged. This follows from feature usage being appended in registry order, as happened for feedback's lines in phase 2; keeping the old place would need an ordering slot in the contract, which this phase does not add.

## Kept in core

- The `--memory <dir>` option and `Agent.memoryRoot` / `memoryRoot` / `memoryDir` plumbing in `agent.ts`, `cli/`, `server/` and `claude/`: a server option. `agent.ts` imports `defaultMemoryRoot` from `features/memory/names.ts`.
- The feedback store's `kind: "memory"` event in `src/store/feedback.ts` (ADR 0130).
- Phase 9 candidates, kept for now: the literal tool list "…remember, …recall, …forget and …ask_human" in the Claude prompt (`src/claude/args.ts`), the log rendering of memory audit rows (`src/cli/format.ts`), and the rule that keeps legacy `agents/*/memory/` notes across a self-update pull (`src/self-update.ts`).

## Consequences

`git grep -il -e remember -e recall -e forget -e memory src` outside the feature lists only those files, the feedback feature, the registry's import, comments, and unrelated uses (process memory metrics, `:memory:` databases, English text). The memory, feedback and chain golden JSON files are unchanged; `feedback-golden.test.ts` reads `featureContext` back as the recorded `memory` key and checks `agent.tools` without order.
