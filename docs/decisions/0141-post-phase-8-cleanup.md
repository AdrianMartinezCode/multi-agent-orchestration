# 0141. Post-phase-8 cleanup

- Status: accepted
- Date: 2026-12-12
- Amends: [0131](0131-dev-agent-limits.md)

## Context

Phase 8 of the feature-module work left five loose ends: `pnpm golden:record` rewrote every golden file in `test/features` and reordered keys, three page tests failed now and then, the stdio bridge listed fewer tools than `/mcp/external`, the index row of [0140](0140-waiter-log-and-safe-takeover.md) described the take-over wrongly, and two dev agents ran out of budget.

## Decision

- **`golden:record` records the files it is given.** `pnpm golden:record <golden test file>...` (for example `test/features/feedback-golden.test.ts`) runs only those files with `GOLDEN_RECORD=1`. With no file, or a name that does not exist or is not `golden*.test.ts`, it prints the problem and exits 2. `golden()` in `test/features/golden.ts` writes a key only when its value differs from the saved one (`isDeepStrictEqual`), so recording leaves unchanged keys, and their key order, as saved. The feedback golden test builds `agent.spec` with `memory` in the place `featureContext` had, as the saved file has it.
- **Agent budgets.** reviewer 2 → 4, architect 2 → 3 (amends 0131's table).
