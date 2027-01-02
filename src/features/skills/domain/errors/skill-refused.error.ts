import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A write of a skill was refused: every problem at once. */
export class SkillRefusedError extends DomainError {
  override readonly name = "SkillRefusedError";
  readonly kind = "invalid";

  constructor(
    readonly problems: readonly {
      readonly at: string;
      readonly problem: string;
    }[],
  ) {
    super(problems.map((p) => `${p.at}: ${p.problem}`).join("\n"));
  }
}
