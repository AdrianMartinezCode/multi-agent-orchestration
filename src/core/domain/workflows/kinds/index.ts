// The workflow kinds (ADR 0122): `kind:` in `WORKFLOW.md` picks one, and
// `sequence` is the default. A new kind is a file here plus a line below.
import { adaptive } from "./adaptive.ts";
import { sequence } from "./sequence.ts";
import type { WorkflowKindDef } from "./types.ts";
import { verificationLoop } from "./verification-loop.ts";

export const WORKFLOW_KINDS = {
  sequence,
  "verification-loop": verificationLoop,
  adaptive,
} as const satisfies Record<string, WorkflowKindDef>;

export type WorkflowKind = keyof typeof WORKFLOW_KINDS;

export const DEFAULT_KIND: WorkflowKind = "sequence";

export function isWorkflowKind(v: unknown): v is WorkflowKind {
  return typeof v === "string" && Object.hasOwn(WORKFLOW_KINDS, v);
}

export function kindDef(kind: WorkflowKind): WorkflowKindDef {
  return WORKFLOW_KINDS[kind];
}

export type {
  KindRunStep,
  KindViewContext,
  WorkflowKindDef,
} from "./types.ts";
