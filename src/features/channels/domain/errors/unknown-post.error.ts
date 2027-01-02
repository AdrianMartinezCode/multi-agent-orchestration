import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A channel has no message with that number. */
export class UnknownPostError extends DomainError {
  readonly kind = "not_found";
}
