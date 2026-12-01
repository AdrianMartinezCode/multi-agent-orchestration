import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "./store.ts";
import type { Envelope } from "./types.ts";

export class UnknownAgentError extends Error {}

/** A short id for a new thread. */
export const newThread = () => `t-${randomUUID().slice(0, 8)}`;

/**
 * Enqueues a message from the human, used by the CLI `send` and `POST /api/messages`.
 * Throws `UnknownAgentError` when `agentsDir` has no `<to>/agent.md`.
 */
export function postFromHuman(
  store: Store,
  agentsDir: string,
  msg: { to: string; body: string; thread?: string | undefined },
): Envelope {
  if (
    !/^[\w-]+$/.test(msg.to) ||
    !existsSync(join(agentsDir, msg.to, "agent.md"))
  ) {
    throw new UnknownAgentError(
      `unknown agent '${msg.to}' (no ${msg.to}/agent.md in ${agentsDir})`,
    );
  }
  if (!msg.body.trim()) throw new Error("message body is empty");
  return store.enqueue({
    thread: msg.thread || newThread(),
    from: "human",
    to: msg.to,
    kind: "tell",
    body: msg.body,
    hops: 0,
  });
}
