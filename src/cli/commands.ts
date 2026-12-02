import { decideApproval, summarize } from "../approvals.ts";
import { cancelThread } from "../cancel.ts";
import {
  defaultWorktreesDir,
  listInstances,
  prunable,
  removeInstance,
} from "../claude/instances.ts";
import { postFromHuman } from "../post.ts";
import { answerQuestion, fromText } from "../questions.ts";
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

/**
 * Cancels a thread's queued and running messages (ADR 0058). From the CLI a
 * running turn is not killed, but it can no longer commit.
 */
export function cancel(ctx: CommandContext, thread: string): void {
  const { messageIds } = cancelThread({ store: ctx.store }, thread);
  ctx.out(
    messageIds.length === 0
      ? `nothing to cancel in thread ${thread}`
      : `cancelled ${messageIds.length} message(s) in thread ${thread}`,
  );
}

/** Lists pending questions from agents, oldest first (ADR 0055). */
export function questions(ctx: CommandContext): void {
  const pending = ctx.store.questions.pending();
  if (pending.length === 0) ctx.out("no pending questions");
  for (const q of pending) {
    const options = q.options.length
      ? `  [${q.options.join(" | ")}]${q.multiple ? " (several)" : ""}`
      : "";
    ctx.out(
      `${q.id}  ${q.agent}  ${q.question}${options}  (thread ${q.thread})`,
    );
  }
}

/** Answers one question: an exact option is chosen, other text is free text. */
export function answer(ctx: CommandContext, id: string, text: string): void {
  const q = ctx.store.questions.get(id);
  if (!q) throw new Error(`no question ${id}`);
  const { question } = answerQuestion(
    { store: ctx.store },
    id,
    fromText(q, text),
  );
  ctx.out(
    `answered ${question.id}: ${question.agent} gets "${question.answer}"`,
  );
}

/**
 * Lists instance worktrees of instantiated Claude agents (ADR 0051); with
 * `prune`, removes those with no pending work, no uncommitted changes and
 * no commits ahead of the workspace.
 */
export function worktrees(
  ctx: CommandContext,
  opts: { prune?: boolean; worktreesDir?: string } = {},
): void {
  const list = listInstances({
    store: ctx.store,
    agentsDir: ctx.agentsDir,
    worktreesDir: opts.worktreesDir ?? defaultWorktreesDir(ctx.agentsDir),
  });
  if (list.length === 0) {
    ctx.out("no instance worktrees");
    return;
  }
  for (const i of list) {
    const state = [
      i.running ? "running" : i.pending > 0 ? `${i.pending} pending` : "idle",
      i.ahead === null ? "ahead ?" : `${i.ahead} ahead`,
      ...(i.dirty ? ["uncommitted changes"] : []),
    ].join(", ");
    if (opts.prune && prunable(i)) {
      removeInstance(i);
      ctx.out(`removed  ${i.folder}  (${i.branch})`);
    } else {
      ctx.out(
        `${opts.prune ? "kept     " : ""}${i.folder}  ${i.branch}  ${state}`,
      );
    }
  }
}
