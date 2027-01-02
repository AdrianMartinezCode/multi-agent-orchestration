import type { StepAt } from "../../domain/model/pending.ts";

export class TakeStepCommand {
  constructor(
    readonly taskId: string | null,
    readonly at: StepAt,
  ) {}
}
