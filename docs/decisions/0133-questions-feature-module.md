# 0133. Questions as a feature module

- Status: accepted
- Date: 2026-12-11

## Context

Phase 4 of the feature modules plan (ADR 0128) moves asking the human a question (ADR 0055) into `src/features/questions/`. Before the move, `ask_human` was a core `Action`: its spec and checks were in `src/tools.ts`, its Prolog term in `src/prolog/facts.ts`, its effect in `src/chain/legacy-execute.ts`. Answering lived in `src/questions.ts`, `src/server/questions-route.ts`, `src/cli/commands.ts` and `src/cli/main.ts`. `test/features/questions-golden.json` was recorded from that code first. It covers `ask_human` on the native, agentbus and Claude hook and SDK paths, `pnpm cli questions` and `answer`, `/api/questions`, an outside caller's `get_task`, notices and `reply_task`, and dismissal on cancel. It checks that behaviour is unchanged.

## Decision

`questions` is one `defineFeature({ id: "questions", tools, routes, cli })`, registered after `feedback`. It needs no new slot, interface or dependency.

- **Tool.** `src/features/questions/tools.ts` holds `MAX_OPTIONS` and the `ask_human` tool: the same spec, the same `toAction` checks and error texts, term `["ask_human"]`, and an `execute` that adds the question to `ctx.questions` and returns the same reply. The held-questions list stays in core (`ActContext.questions`, saved by `commit.ts` with the turn), like `outgoing`; a feature tool's `execute` already gets that context. The `ask_human` member of core's `Action`, its `toAction` case, its `actionTerm` case and its `legacyExecute` branch are gone.
- **Answering.** `answer.ts` is the old `src/questions.ts`. `route.ts` is the old `questions-route.ts`, mounted through the routes slot; its `events` is now optional, as the slot's deps type it. `cli.ts` has the `questions` and `answer` commands with the same output and the same `UsageError`.
- **Unchanged:** `rules/gate.pl` (`ask_human_any/0`), the prompt text and the page.

**Tool order changes**: `ask_human` now comes after the feedback tools, last of the feature tools, in `agentToolSpecs` and on agentbus `tools/list`; before it was second, after `send_message`. Its name, description and schema are unchanged. The golden tests check tool lists without order; `test/agentbus.test.ts`, which checks the order, is updated.

**Usage text order changes**: the `questions` and `answer <id> "<text>"` lines of `pnpm cli --help` and every usage error now come from the feature's `CliCommand.usage`. `featureUsage()` appends them after the feedback line, so they sit between `feedback` and `approvals` instead of after `cancel <thread>`. Their text and padding are unchanged. The golden test keeps a usage error's lines sorted, so it checks the text and not the order.

## Kept in core

- The questions store (`src/store/questions.ts`, the schema, `sqlite-store.ts`), as the feedback store stayed in ADR 0130.
- Dismissal (`dismiss.ts`, `cancel.ts`, `cli/stack.ts`, the cancel output in `cli/commands.ts`), the events, notices and subscriptions, and the `/api/agents` pending count that approvals share.
- A task's `input-required` question: it belongs to tasks (`update_task`, `reply_task`, `get_task`, `task-feed.ts`, `tasks.ts`), not to `ask_human`.
- Text inside core prompt sections: the `ask_human` lines of `## Runtime` (`src/context.ts`, `src/claude/args.ts`), `prompt-files.ts` and the verification-loop router. The `context` slot appends a whole section after workflows (ADR 0132), so moving these lines would change the prompt.
- No slot fits the outside-caller texts and notices about pending questions (`agentbus/external-notices.ts`, `notices.ts`): `noticeHint` covers only finished tasks.
- The log rendering in `cli/format.ts`, as for memory (ADR 0132).

## Consequences

Outside `src/features/questions/`, `git grep -il -e ask_human -e question src` lists only the files above, plus the registry's import, the held-questions plumbing (`act.ts`, `commit.ts`, `turn.ts`, `turns.ts`, `code-runner.ts`, `agentbus/server.ts`, the Claude runners), the task tool texts in `tools.ts`, and the doc comment of `prolog/facts.ts` that lists every action term. `types.ts`, `chain/legacy-execute.ts` and `cli/main.ts` no longer name questions. Test fixtures that built `ask_human` as a core `Action` (`test/gate.cases.ts`, `test/address.test.ts`) now build it as a feature action, or use another core action. The chain, memory and feedback golden JSON files are unchanged.
