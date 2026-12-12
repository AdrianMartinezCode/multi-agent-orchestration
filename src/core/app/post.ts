import { existsSync } from "node:fs";
import { join } from "node:path";
import { teamSource } from "../../adapters/definitions/teams.ts";
import type { Ids } from "../../ports/ids.ts";
import type { Store } from "../../ports/store/store.ts";
import { resolveTarget } from "../domain/address.ts";
import type { Envelope } from "../domain/types.ts";

export class UnknownAgentError extends Error {}

/** A short id for a new thread. */
export const newThread = (ids: Ids) => `t-${ids.shortId()}`;

/** True when `agentsDir` has `<id>/agent.md` and `id` is a plain name. */
export function agentExists(agentsDir: string, id: string): boolean {
  return /^[\w-]+$/.test(id) && existsSync(join(agentsDir, id, "agent.md"));
}

/**
 * Enqueues a message from the human, used by the CLI `send` and `POST /api/messages`.
 * `to` is an agent id or `team:<id>`, which goes to the team's lead (ADR 0096).
 * Throws `UnknownAgentError` when there is no such agent (`<to>/agent.md` in
 * `agentsDir`) or team.
 */
export function postFromHuman(
  store: Store,
  agentsDir: string,
  msg: { to: string; body: string; thread?: string | undefined },
  ids: Ids,
): Envelope {
  const target = resolveTarget(teamSource(agentsDir), msg.to);
  if ("error" in target) throw new UnknownAgentError(target.error);
  const { agent, team } = target;
  if (!agentExists(agentsDir, agent)) {
    throw new UnknownAgentError(
      `unknown agent '${agent}' (no ${agent}/agent.md in ${agentsDir})`,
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
