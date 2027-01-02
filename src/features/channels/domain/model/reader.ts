// The instance of one task as a channel it is in sees it.

import type { Task } from "../../../../core/task/domain/model/task.ts";
import type { JoinedChannel } from "./membership.ts";
import type { Reader } from "./pending.ts";

export function readerOf(taskId: string, joined: JoinedChannel): Reader {
  const task = joined.members.find((member) => member.id === taskId) as Task;
  // The oldest of the agent; at the same time, the first in `members`.
  const first = joined.members
    .filter((other) => other.agent === task.agent)
    .reduce((a, b) => (b.createdAt < a.createdAt ? b : a));
  return {
    taskId,
    agent: task.agent,
    ownsChannel: joined.ownsChannel,
    since: task.createdAt,
    firstOfAgent: first.id === taskId,
  };
}
