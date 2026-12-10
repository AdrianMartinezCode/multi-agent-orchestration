import type { ActContext, ToolOutcome } from "../act.ts";
import type { GateInput } from "../gate.ts";
import type { Action, GateResult, ToolCall } from "../types.ts";

/** The fixed stage order of the tool-call chain (ADR 0128, 0129). */
export const STAGES = [
  "resolve",
  "guards",
  "gate",
  "approvals",
  "limits",
  "budget",
  "audit",
  "execute",
  "metrics",
] as const;
export type Stage = (typeof STAGES)[number];

/** Where a tool call came in (1a: the native runner and agentbus internal). */
export type ToolPath = "native" | "agentbus";

/** One side effect the execute stage performed; a denied call leaves none. */
export type Effect = { kind: string };
export type EffectSink = { effects: Effect[]; push(e: Effect): void };

export type ChainContext = ActContext & { path: ToolPath; effects: EffectSink };

/** What the steps know about one call so far; a step fills in its part. */
export type ChainState = {
  call: ToolCall;
  ctx: ChainContext;
  action?: Action;
  /** The team a `team:<id>` address named (ADR 0096). */
  team?: string;
  /** Task facts for the gate (ADR 0067, 0090). */
  facts?: NonNullable<GateInput["task"]>;
  input?: GateInput;
  /** The gate's answer, before approvals settle it. */
  gateResult?: GateResult;
  /** The settled decision and its text (ADR 0037). */
  result?: GateResult;
  text?: string;
  outcome?: ToolOutcome;
};

/** One chain step; it continues with `await next()`, or stops by not calling it. */
export type Interceptor = {
  stage: Stage;
  id: string;
  /** Core steps run before feature steps in the same stage. */
  core?: boolean;
  run(state: ChainState, next: () => Promise<void>): Promise<void>;
};
