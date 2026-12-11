# Plan: feature modules and one tool-call chain

Decision: [ADR 0128](../../decisions/0128-feature-modules-tool-call-chain.md). One PR per phase. Every phase keeps `pnpm check` green and changes no behaviour (golden tests in `test/chain/golden.test.ts`, recorded before phase 1a).

- [ ] **1a. Registry and chain, `act.ts` only.** Add `src/features/{types,registry}.ts` (an empty `FEATURES` array, the lookup maps and the collision checks), `src/chain/{types,run,core-steps,legacy-execute}.ts` and `src/clock.ts`. Only `act.ts` `runTool` moves onto the chain, so the native runner (`turn.ts`) and agentbus internal (`agentbus/server.ts`) use it. Hub files may read the empty registry, as a no-op. Tests: golden equivalence (committed first, from today's `runTool`), order, stop, deny, registry collisions, and the runtime part of PEP coverage on the native and agentbus paths.
- [x] **1b. The other paths.** `code-tool.ts`, `capabilities/run-tool.ts`, `task-service.ts` (with a `throwOnDeny` adapter, for external and HTTP) and the hook and SDK path (`decideToolUse` in `server/gate-route.ts`) run on the chain. `pep-coverage` extends to every path and adds the static scan ("no side effect can skip a PEP").
- [x] **2. `feedback`** moves to `src/features/feedback/`: tools, `handles_feedback` field and fact, migration v17, route, CLI, external tool. Afterwards no core file names feedback, except the feedback store in `src/store/` and the registry's import of the feature. Contract slots it added: [ADR 0130](../../decisions/0130-feature-contract-slots.md).
- [x] **3. `memory`**: remember, recall and forget, plus `pnpm cli memory`. The `## Memory` prompt section, `pnpm cli memory [import]` and the memory view of `GET /api/agents/:id` live in `src/features/memory/`. Contract slots it added: [ADR 0132](../../decisions/0132-feature-context-slot.md).
- [x] **4. `questions`**: `ask_human`, answers. The tool, `answerQuestion`, `pnpm cli questions`/`answer` and `/api/questions` live in `src/features/questions/`; the store, dismissal and held questions stay core. No new slot: [ADR 0133](../../decisions/0133-questions-feature-module.md).
- [x] **5. `approvals`**: `list_approvals`, `decide_approval`, `/api/approvals` and `pnpm cli approvals`/`approve`/`reject` live in `src/features/approvals/`. `settle`, `decideApproval`, the stores and `external grant`/`revoke` stay core. New field `ExternalTool.offered`: [ADR 0134](../../decisions/0134-feature-modules-approvals.md).
- [ ] **6. `workflows`**: `read_workflow`, router, `pnpm cli workflows`.
- [ ] **7. `plans`**: get, set and update plan, migration v16. Depends on workflows and tasks.
- [ ] **8. `tasks`**: task tools, delegation guards and facts, external tools, routes. The task store and the `task:` thread helpers stay core.
- [ ] **9. Contract**: remove `legacy-execute.ts` and the `act.ts` branches. Add `test/core-imports.test.ts` so core files cannot import `src/features/*`.

Later, not planned: `web/src/features/<id>/` when a feature's view changes.
