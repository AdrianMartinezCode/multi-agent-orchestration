import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A task has no such channel, or the channel takes no more posts. */
export class ChannelRefusedError extends DomainError {
  readonly kind = "conflict";
}
