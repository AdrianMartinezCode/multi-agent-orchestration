import type { Definitions } from "../../ports/definitions.ts";
import type { Ids } from "../../ports/ids.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import { resolveTarget } from "../domain/address.ts";
import type { Envelope } from "../domain/types.ts";

export class UnknownAgentError extends Error {}

/** A short id for a new thread. */
export const newThread = (ids: Ids) => `t-${ids.shortId()}`;

/**
 * Enqueues a message from the human, used by the CLI `send` and `POST /api/messages`.
 * `to` is an agent id or `team:<id>`, which goes to the team's lead (ADR 0096).
 * Throws `UnknownAgentError` when there is no such agent (`<to>/agent.md` in
 * `defs.agentsDir`) or team.
 */
export function postFromHuman(
  store: Pick<MessageQueue, "enqueue">,
  defs: Definitions,
  msg: { to: string; body: string; thread?: string | undefined },
  ids: Ids,
): Envelope {
  const target = resolveTarget(defs, msg.to);
  if ("error" in target) throw new UnknownAgentError(target.error);
  const { agent, team } = target;
  if (!defs.hasAgent(agent)) {
    throw new UnknownAgentError(
      `unknown agent '${agent}' (no ${agent}/agent.md in ${defs.agentsDir})`,
    );
  }
  if (!msg.body.trim()) throw new Error("message body is empty");
  return store.enqueue({
    thread: msg.thread || newThread(ids),
    from: "human",
    to: agent,
    kind: "tell",
    body: msg.body,
    hops: 0,
    ...(team && { team }),
  });
}
