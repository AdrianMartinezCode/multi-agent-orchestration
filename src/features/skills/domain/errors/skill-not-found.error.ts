import { DomainError } from "../../../../core/shared/domain.error.ts";

/** No skill, or no version of it, under what was asked for. */
export class SkillNotFoundError extends DomainError {
  override readonly name = "SkillNotFoundError";
  readonly kind = "not_found";
}
