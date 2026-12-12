# 0139. Feature modules phase 9: the contract

- Status: accepted
- Date: 2026-12-12

## Context

ADR 0128 planned a last phase: remove `src/chain/legacy-execute.ts` and the `act.ts` branches, and add a test so core files cannot import features. Phases 2 to 8 moved every feature tool out of `legacyExecute`. One branch was left in it, `send_message`, which ADR 0137 keeps in core, plus an `unsupported action` fallback that nothing reaches. `act.ts` has had no branches since phase 1a: `runTool` only builds the chain context and runs the chain.

## Decision

- **`legacy-execute.ts` is gone.** The `send_message` effect is a private `sendMessage` next to `execute` in `src/chain/core-steps.ts`. The effect is pushed before it, the envelope has the same keys in the same order, and the reply is `sent to <to>` plus ` (team <t>)` when there is a team. The `unsupported action '<kind>'` fallback stays inline in `execute` as a guard, with the same text and the effect push before it. Nothing reaches it: `toAction` builds only `send_message` or feature actions, `resolveAction` never changes the kind, code and capability tools take the handler branch, and the hook applies nothing.
- **`act.ts` stays as it is.** There was nothing left to remove; the plan's phase 1a line is ticked for that reason.
- **`test/core-imports.test.ts`.** Core is every `src/**/*.ts` outside `src/features/`. It fails if a core file imports a `src/features/` file that is not on the allow-list, and if an allow-list entry is no longer imported by any core file. The allow-list has three files, each with a reason:
  - `src/features/registry.ts`: the bridge, lookups only (ADR 0128, 0130);
  - `src/features/types.ts`: the bridge, contract types only;
  - `src/features/context.ts`: the context slot (ADR 0132), which folds `registry.features` and names no feature.
- **What the scan reads.** After stripping comments, the static specifiers of `import … from`, `import "x"`, `export … from` and `import("x")` with a string literal, resolved from the importing file. It cannot catch computed specifiers (a template literal, a variable), `require`, or paths built at runtime. The test header says so; those need review. The shape is that of `test/chain/pep-coverage.test.ts`: a directory scan, an allow-list with a reason per entry, a stale-entry check.
- **`defaultMemoryRoot` moves to core `src/memory-root.ts`.** `agent.ts` imported it from `features/memory/names.ts`, the one core import outside the allow-list. It is the same function and value; `features/memory/cli.ts` imports it from there too. ADR 0132 said `agent.ts` imports it from the feature; that no longer holds.
- **Kept in core on purpose.** `src/claude/args.ts`, `src/cli/format.ts` and `src/self-update.ts`, listed in ADR 0132 as phase 9 candidates, import nothing from features and are not feature behaviour. They stay.

## Consequences

- A core file cannot start naming a feature, directly or through a re-export, without the test failing. A new bridge file needs an allow-list entry with a reason.
- Behaviour is unchanged. Every `*golden*.json` is as before; the existing chain, feature and pep-coverage tests cover the `send_message` move.
- Not done here: feature-to-feature imports and the load-order hazard (ADR 0130, 0138), `Action` variants that tasks still have in core (`src/types.ts`), and making `send_message` a feature.
