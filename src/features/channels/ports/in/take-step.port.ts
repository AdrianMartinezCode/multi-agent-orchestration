import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { TakeStepCommand } from "../../commands/take-step/take-step.command.ts";

/** What a step adds; null for nothing. */
export type StepText = { readonly channelId: string; readonly text: string };

export interface TakeStepPort
  extends UseCase<TakeStepCommand, Promise<StepText | null>> {}
