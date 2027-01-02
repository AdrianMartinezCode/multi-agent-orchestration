/**
 * The tests a landing of eval cases runs (ADR 0201): each reads the content of a
 * file below `agents/<id>/evals`, `teams/<id>/evals`, `evals/fixtures` or
 * `evals/rubrics` of this repo's `agentbus/`, which is all a landing can change.
 * `test/setup-eval-reads.ts` fails a test file that reads one and is not here.
 */
export const LANDING_TESTS: readonly string[] = [
  "test/features/evals",
  // Records the rubrics' hashes in its golden file.
  "test/features/store-golden.test.ts",
  // Reads the product-operations case and its fixture.
  "test/onboarding-product-operations.test.ts",
  // Reads two rubrics to prove the reads are seen.
  "test/eval-reads-guard.test.ts",
];
