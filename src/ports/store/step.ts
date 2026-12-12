import type { TurnStep } from "../../core/domain/steps.ts";

/** Steps of committed turns (version 7, ADR 0045). */
export interface StepStore {
  /** Writes a turn's steps; called inside the turn's commit. */
  save(messageId: string, steps: TurnStep[]): void;
  /** The steps of the turn that delivered `messageId`, in order. */
  forMessage(messageId: string): TurnStep[];
}
