// The verification-loop `kindView` the server sends (ADR 0119), typed by the
// server's own types (type-only imports), next to `wire.ts`.

export type {
  Finding,
  LoopIteration,
  LoopOutcome,
  LoopRunView,
  Verdict,
  VerifierCheck,
} from "../../src/core/app/queries/verification-loop-runs.ts";
export type {
  LoopFile,
  LoopSettings,
  VerificationLoopView,
} from "../../src/core/domain/workflows/kinds/verification-loop.ts";
