import { decideApproval, summarize } from "../approvals.ts";
import { postFromHuman } from "../post.ts";
import type { Store } from "../store.ts";
import { formatLogRow } from "./format.ts";

export type CommandContext = {
  store: Store;
  agentsDir: string;
  out: (line: string) => void;
};

/** Enqueues a message from the human and prints its id and thread. */
export function send(
  ctx: CommandContext,
  agent: string,
  body: string,
  thread?: string,
): void {
  const msg = postFromHuman(ctx.store, ctx.agentsDir, {
    to: agent,
    body,
    thread,
  });
  ctx.out(`${msg.id}  thread ${msg.thread}`);
}

/** Prints messages, gate decisions and final turn texts, oldest first. */
export function log(
  ctx: CommandContext,
  opts: { thread?: string; limit?: number } = {},
): void {
  for (const row of ctx.store.log(opts)) {
    const line = formatLogRow(row);
    if (line) ctx.out(line);
  }
}

/** Lists pending approvals, oldest first (ADR 0037). */
export function approvals(ctx: CommandContext): void {
  const pending = ctx.store.approvals.pending();
  if (pending.length === 0) ctx.out("no pending approvals");
  for (const a of pending) {
    ctx.out(
      `${a.id}  ${a.agent}  ${summarize(a)}  (${a.rule}, thread ${a.thread})`,
    );
  }
}

/** Approves or rejects one request; the agent gets a message in its thread. */
export function decide(
  ctx: CommandContext,
  id: string,
  approve: boolean,
  reason?: string,
): void {
  const { approval } = decideApproval(
    { store: ctx.store },
    id,
    approve,
    reason,
  );
  ctx.out(
    `${approve ? "approved" : "rejected"} ${approval.id}: ${approval.agent} ${summarize(approval)}`,
  );
}
