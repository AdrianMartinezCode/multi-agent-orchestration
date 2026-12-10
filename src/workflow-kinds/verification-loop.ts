// A maker, one or more verifiers, repeated until it passes or a limit is hit
// (ADR 0121). Its keys, check, router note and view are filled in by its own
// change; until then it adds nothing.
import type { WorkflowKindDef } from "./types.ts";

export const verificationLoop: WorkflowKindDef = { rootKeys: [], fileKeys: [] };
