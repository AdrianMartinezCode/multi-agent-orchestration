# 0141. Post-phase-8 cleanup

- Status: accepted
- Date: 2026-12-12
- Amends: [0131](0131-dev-agent-limits.md), [0138](0138-feature-modules-tasks-external.md)

## Context

Phase 8 of the feature-module work left five loose ends: `pnpm golden:record` rewrote every golden file in `test/features` and reordered keys, three page tests failed now and then, the stdio bridge listed fewer tools than `/mcp/external`, the index row of [0140](0140-waiter-log-and-safe-takeover.md) described the take-over wrongly, and two dev agents ran out of budget.

## Decision

- **`golden:record` records the files it is given.** `pnpm golden:record <golden test file>...` (for example `test/features/feedback-golden.test.ts`) runs only those files with `GOLDEN_RECORD=1`. With no file, or a name that does not exist or is not `golden*.test.ts`, it prints the problem and exits 2. `golden()` in `test/features/golden.ts` writes a key only when its value differs from the saved one (`isDeepStrictEqual`), so recording leaves unchanged keys, and their key order, as saved. The feedback golden test builds `agent.spec` with `memory` in the place `featureContext` had, as the saved file has it. The recorder writes plain `JSON.stringify` output, so run `pnpm format` after recording a file that changed.
- **The page's thread redirect no longer undoes a click.** `useSelection` sent the bare thread list on to the selected thread using the route of the last render. After a click that had pushed `/db`, React still ran the effect with the old route and replaced `/db` with `/threads/t1`, so "switches to the database tab and back" failed when its `ready()` returned before the effect had run. The effect now redirects only while the address itself still parses to the bare thread list. The `agent-details` and `metrics` page tests did not fail in 30 runs each, under load, so they are unchanged. A fourth test, in `workflows-view`, did fail once under that load (its heading shows from the name before the fetch resolves) and now waits for the fetched description.
- **The stdio bridge lists every feature's external tools** (answers the open question in [0138](0138-feature-modules-tasks-external.md), whose bridge list stayed byte-identical on purpose). `bridgeToolDefs()` is deleted: the bridge lists `[...externalTools(), ...NOTICE_TOOLS, ...grantedToolDefs()]`, the order `/mcp/external` uses, so Claude Desktop sees `give_feedback` and `list_feedback` after the task tools. Calls already forwarded to the server. Two golden files record that list and are re-recorded in the commit after the code (`pnpm golden:record test/features/tasks-external-golden.test.ts test/features/approvals-golden.test.ts`): `tasks-external-golden.json` (`list.stdio.tools` and `list.stdio.sessionTools`) and `approvals-golden.json` (`external.toolNames.stdio.granted` and `.ungranted`). Each gains only those two names.
- **The index row of 0140** now says the take-over signals the old pid in the session's own pid file, and only if that process has `wait-notices` in its command line. The body of 0140 already said so.
- **Agent budgets.** reviewer 2 → 4, architect 2 → 3 (amends 0131's table).

## Consequences

- Recording a golden file is one command naming the file, and only changed keys are rewritten.
- A client of the stdio bridge sees the same tools as one of `/mcp/external`; a new feature's external tool shows up in both without a bridge change.
- Between the code and the golden commit of the bridge change the feature golden tests fail by design.
