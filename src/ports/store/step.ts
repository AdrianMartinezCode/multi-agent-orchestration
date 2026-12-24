import type { TurnStep } from "../../core/domain/steps.ts";

/** Steps of committed turns (version 7, ADR 0045). */
export interface StepStore {
  /** Writes a turn's steps; called inside the turn's commit. */
  save(messageId: string, steps: TurnStep[]): void;
  /** The steps of the turn that delivered `messageId`, in order. */
  forMessage(messageId: string): TurnStep[];
  /**
   * Only the steps the subagent queries read, in order: subagent tool calls
   * and steps with a `parent`. For the graph and subagents routes.
   */
  subagentSteps(messageId: string): TurnStep[];
}
