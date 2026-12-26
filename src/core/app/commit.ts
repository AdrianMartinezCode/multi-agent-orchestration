import type { EventPublisher } from "../../ports/events.ts";
import type { AuditEntry, AuditLog } from "../../ports/store/audit.ts";
import type { NewQuestion } from "../../ports/store/question.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { TurnRepo } from "../../ports/store/turn.ts";
import type { TurnMetrics } from "../domain/metrics.ts";
import type { TurnStep } from "../domain/steps.ts";
import type { AgentId, Envelope, ToolCall } from "../domain/types.ts";
import type { Outgoing } from "./act.ts";
import { emitCancelled } from "./dismiss.ts";
import {
  applyTaskOps,
  settleAfterCommit,
  type TaskOp,
  type TaskOpsStore,
} from "./tasks.ts";

export type TurnCommit = {
  trigger: Envelope;
  agent: AgentId;
  output: string;
  toolCalls: ToolCall[];
  outgoing: Outgoing[];
  /** Audit rows still to write; empty when they were written as they happened. */
  audit?: AuditEntry[];
  /** Model calls and tool calls, stored with the turn (ADR 0045). */
  steps?: TurnStep[];
  /** What the turn used (ADR 0053). */
  metrics?: TurnMetrics;
  /** Of `metrics.costUsd`, what failed runs already charged to the task (ADR 0192). */
  chargedUsd?: number;
  /** Questions to the human the turn asked (ADR 0055). */
  questions?: NewQuestion[];
  /** Task changes the turn asked for (ADR 0065). */
  taskOps?: TaskOp[];
};

/** What a turn's commit writes to. */
export type CommitStore = TaskOpsStore &
  Pick<MessageQueue, "complete"> &
  AuditLog &
  TurnRepo &
  Pick<Repositories, "steps">;

/**
 * Ends a turn in one transaction (ADR 0014): audit rows, outgoing messages, the
 * turn record and `complete` commit or roll back together. `message_queued` is
 * emitted only after the commit, so a rolled-back message is never announced.
 */
export function commitTurn(
  store: CommitStore,
  turn: TurnCommit,
  events?: EventPublisher,
): Envelope[] {
  const queued = store.transaction(() => {
    for (const entry of turn.audit ?? []) store.audit(entry);
    // Every message a turn sends was caused by the message it delivered (ADR 0043).
    const sent = turn.outgoing.map((msg) =>
      store.enqueue({ ...msg, cause: turn.trigger.id }),
    );
    const asked = (turn.questions ?? []).map((q) => store.questions.add(q));
    store.steps.save(turn.trigger.id, turn.steps ?? []);
    store.saveTurn({
      messageId: turn.trigger.id,
      agent: turn.agent,
      outputText: turn.output,
      toolCalls: turn.toolCalls,
      ...(turn.metrics && { metrics: turn.metrics }),
    });
    store.complete(turn.trigger.id);
    // After complete: a task op that ends this thread must not cancel the
    // message this turn delivered.
    const tasks = applyTaskOps(store, turn.taskOps ?? []);
    // And the task settles only once its thread is idle.
    const settled = settleAfterCommit(
      store,
      turn.trigger,
      turn.agent,
      turn.output,
      Math.max(0, (turn.metrics?.costUsd ?? 0) - (turn.chargedUsd ?? 0)),
    );
    return {
      sent: [
        ...sent,
        ...tasks.queued,
        ...(settled.notice ? [settled.notice] : []),
      ],
      asked,
      cancelled: [...tasks.cancelled, ...settled.ended],
    };
  });
  // Asked before cancelled: a question the same commit dismissed must not come back.
  for (const question of queued.asked) {
    events?.emit({ type: "question_asked", question });
  }
  emitCancelled({ ...(events && { events }) }, queued.cancelled);
  for (const message of queued.sent) {
    events?.emit({ type: "message_queued", message });
  }
  return queued.sent;
}
