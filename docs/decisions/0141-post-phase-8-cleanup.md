# 0141. Post-phase-8 cleanup

- Status: accepted
- Date: 2026-12-12
- Amends: [0131](0131-dev-agent-limits.md)

## Context

Phase 8 of the feature-module work left five loose ends: `pnpm golden:record` rewrote every golden file in `test/features` and reordered keys, three page tests failed now and then, the stdio bridge listed fewer tools than `/mcp/external`, the index row of [0140](0140-waiter-log-and-safe-takeover.md) described the take-over wrongly, and two dev agents ran out of budget.

## Decision

- **`golden:record` records the files it is given.** `pnpm golden:record <golden test file>...` (for example `test/features/feedback-golden.test.ts`) runs only those files with `GOLDEN_RECORD=1`. With no file, or a name that does not exist or is not `golden*.test.ts`, it prints the problem and exits 2. `golden()` in `test/features/golden.ts` writes a key only when its value differs from the saved one (`isDeepStrictEqual`), so recording leaves unchanged keys, and their key order, as saved. The feedback golden test builds `agent.spec` with `memory` in the place `featureContext` had, as the saved file has it.
- **The stdio bridge lists every feature's external tools** (answers the open question in [0138](0138-feature-modules-tasks-external.md), whose bridge list stayed byte-identical on purpose). `bridgeToolDefs()` is deleted: the bridge lists `[...externalTools(), ...NOTICE_TOOLS, ...grantedToolDefs()]`, the order `/mcp/external` uses, so Claude Desktop sees `give_feedback` and `list_feedback` after the task tools. Calls already forwarded to the server. Two golden files record that list and are re-recorded in the commit after the code (`pnpm golden:record test/features/tasks-external-golden.test.ts test/features/approvals-golden.test.ts`): `tasks-external-golden.json` (`list.stdio.tools` and `list.stdio.sessionTools`) and `approvals-golden.json` (`external.toolNames.stdio.granted` and `.ungranted`). Each gains only those two names.
- **Agent budgets.** reviewer 2 → 4, architect 2 → 3 (amends 0131's table).
