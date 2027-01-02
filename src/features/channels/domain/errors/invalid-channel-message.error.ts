import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A message that is empty, too long, or whose headline is too long. */
export class InvalidChannelMessageError extends DomainError {
  readonly kind = "invalid";
}
