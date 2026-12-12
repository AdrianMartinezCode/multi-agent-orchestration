// The verification-loop `kindView` the server sends (ADR 0119), typed by the
// server's own types (type-only imports), next to `wire.ts`.

export type {
  Finding,
  LoopFile,
  LoopIteration,
  LoopOutcome,
  LoopRunView,
  LoopSettings,
  Verdict,
  VerificationLoopView,
  VerifierCheck,
} from "../../src/contract/wire.ts";
