// Which channels an instance is in (semantics.md, "Which channels an instance
// is in"): the nearest one above its task and every one its task owns.

import type { Task } from "../../../../core/task/domain/model/task.ts";
import type { Channel } from "./channel.ts";

export type JoinedChannel = {
  readonly channel: Channel;
  /** The task the channel belongs to. */
  readonly owner: Task;
  readonly ownsChannel: boolean;
  /** The tasks in the channel, the owner's first, whether or not they take part. */
  readonly members: readonly Task[];
};

export type Membership = {
  /** The channels of the instance; the first is the one it posts to. */
  readonly channels: readonly JoinedChannel[];
};

/**
 * The owner tasks of the channels of `chain[0]`, whose parents follow it: its
 * own when it opens one, then the nearest above it.
 */
export function channelOwners(
  chain: readonly Task[],
  opens: (task: Task) => boolean,
): Task[] {
  const [self, ...above] = chain;
  if (!self) return [];
  const nearest = above.find(opens);
  return [...(opens(self) ? [self] : []), ...(nearest ? [nearest] : [])];
}
