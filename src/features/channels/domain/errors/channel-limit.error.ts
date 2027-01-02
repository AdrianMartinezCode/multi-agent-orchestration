import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A task or a channel has posted as much as it may. */
export class ChannelLimitError extends DomainError {
  readonly kind = "conflict";
}
