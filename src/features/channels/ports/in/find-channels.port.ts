import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { Membership } from "../../domain/model/membership.ts";
import type { FindChannelsQuery } from "../../queries/find-channels/find-channels.query.ts";

export interface FindChannelsPort
  extends UseCase<FindChannelsQuery, Membership> {}
