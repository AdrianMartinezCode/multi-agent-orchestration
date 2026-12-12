import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type { AgentId, ToolCall } from "../../core/domain/types.ts";

export type TurnRecord = {
  messageId: string;
  agent: AgentId;
  outputText: string;
  toolCalls: ToolCall[];
  /** What the turn used (ADR 0053). */
  metrics?: TurnMetrics;
};

/** Committed turns. Their steps are saved through `StepStore` in the same transaction. */
export interface TurnRepo {
  saveTurn(turn: TurnRecord): void;
}
