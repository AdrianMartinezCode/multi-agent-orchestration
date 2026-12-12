import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import { decideApproval, summarize } from "../../../core/app/approvals.ts";
import type { CliCommand } from "../../adapter-types.ts";

/** `pnpm cli approvals`, `approve <id>` and `reject <id>` (ADR 0037). */
export const APPROVALS_CLI: CliCommand[] = [
  {
    name: "approvals",
    usage:
      "approvals                               list actions waiting for your approval",
    run: (ctx) => approvals(ctx),
  },
  {
    name: "approve",
    usage:
      "approve <id>                            approve one; the agent is told to retry",
    run: (ctx, rest) => decide(ctx, "approve", rest),
  },
  {
    name: "reject",
    usage:
      "reject <id> [--reason <text>]           reject one; the agent is told why",
    run: (ctx, rest) => decide(ctx, "reject", rest),
  },
];

/** Lists pending approvals, oldest first (ADR 0037). */
function approvals(ctx: CommandContext): void {
  const pending = ctx.store.approvals.pending();
  if (pending.length === 0) ctx.out("no pending approvals");
  for (const a of pending) {
    ctx.out(
      `${a.id}  ${a.agent}  ${summarize(a)}  (${a.rule}, thread ${a.thread})`,
    );
  }
}

/** Approves or rejects one request; the agent gets a message in its thread. */
function decide(
  ctx: Parameters<CliCommand["run"]>[0],
  command: "approve" | "reject",
  rest: string[],
): void {
  const [id] = rest;
  if (!id || rest.length > 1) throw new UsageError(`${command} needs <id>`);
  const approve = command === "approve";
  // The global --reason option, as before the move (ADR 0134).
  const flag = ctx.flags.reason;
  const reason = typeof flag === "string" ? flag : undefined;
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
