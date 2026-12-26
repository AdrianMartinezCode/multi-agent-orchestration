// Tasks ride on the message queue (ADR 0065): a task's work runs as messages
// in its own thread `task:<id>`. This module moves tasks through their states
// as turns start, commit and fail, and tells an agent caller what happened.

import { registry } from "../../features/registry.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type {
  Repositories,
  Store,
  Transactional,
} from "../../ports/store/store.ts";
import type { Caller, Task, TaskState } from "../../ports/store/task.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { canMove, isFinal, taskIdOf } from "../domain/task.ts";
import type { Action, AgentId, Envelope, TeamId } from "../domain/types.ts";
import {
  type CancelledThread,
  changed,
  dismissThread,
  emitCancelled,
  endThread,
} from "./dismiss.ts";
import { resumedBody, timedOutTwice, timeoutCount } from "./task-timeout.ts";

/** A task change a turn asked for, applied only when the turn commits. */
export type TaskOp =
  | {
      op: "create";
      id: string;
      agent: AgentId;
      input: string;
      requestedBy: Caller;
      parentTaskId?: string;
      /** From the target's cap and the parent's budget left (ADR 0067). */
      budgetUsd?: number;
      /** The repo the agent works in, normalised (ADR 0073). */
      workspace?: string;
      /** The `team:<id>` it was addressed to; `agent` is its lead (ADR 0096). */
      team?: TeamId;
      /** Absent for the human and outside callers: they read tasks instead. */
      replyThread?: string;
      cause?: string;
    }
  | {
      op: "update";
      taskId: string;
      state: "input-required" | "completed" | "failed";
      message: string;
    }
  | {
      op: "reply";
      taskId: string;
      from: Caller;
      message: string;
      cause?: string;
      /** How the reply reached a task its sender did not create (ADR 0114). */
      via?: string;
    }
  | {
      op: "cancel";
      taskId: string;
      by: Caller;
      /** The thread the cancel is made from; absent outside an agent's turn. */
      thread?: string;
      /** Replaces `canceled by <by>`as the task's error and its subtasks' (ADR 0154: `plugin removed`). */
      reason?: string;
    };

/** What the task operations read and write: the queue, tasks, and what waits on the human. */
export type TaskOpsStore = Pick<
  MessageQueue,
  "maxAttempts" | "enqueue" | "get" | "fail" | "cancelThread"
> &
  Transactional &
  Pick<ThreadQueries, "threadMessages"> &
  Pick<Repositories, "tasks" | "questions" | "approvals">;

/** The task a message belongs to, if its thread is a task's. */
export function taskOf(store: TaskOpsStore, message: Envelope): Task | null {
  const id = taskIdOf(message.thread);
  return id ? store.tasks.get(id) : null;
}

/** Callers that hear back through their inbox: agents, not the human, outside sessions or eval runs (ADR 0162). */
const hasInbox = (caller: Caller) =>
  caller !== "human" &&
  !caller.startsWith("external:") &&
  !caller.startsWith("evals:");

/**
 * Why `actor` may not take a task action, or null. Checked before the gate:
 * which task an action touches is structure, not policy. Only the task's own
 * agent updates it, from inside its thread. Whose task a reply, cancel or read
 * names goes to the gate as a relation (ADR 0090, 0114).
 */
export function taskActionError(
  store: TaskOpsStore,
  action: Action,
  actor: Caller,
  /** The thread the actor acts from; outside callers have none. */
  thread?: string,
): string | null {
  if (action.kind === "update_task") {
    const id = thread === undefined ? null : taskIdOf(thread);
    const task = id ? store.tasks.get(id) : null;
    if (!task || task.agent !== actor) {
      return "update_task works only on a task you are doing, from its thread";
    }
    return isFinal(task.state) ? `task ${task.id} is ${task.state}` : null;
  }
  if (action.kind === "reply_task") {
    const task = store.tasks.get(action.taskId);
    if (!task) return `no task ${action.taskId}`;
    // A working task takes the reply for its next turn (ADR 0146), unless it
    // waits on the human: a reply cannot stand in for their answer (ADR 0144).
    if (task.state === "working") return whyHumanOnly(store, task, actor);
    if (task.state !== "input-required") {
      return `task ${task.id} is ${task.state}, not waiting for input`;
    }
  }
  // Whose task it is goes to the gate as `cancel_task(Relation)` (ADR 0090).
  if (action.kind === "cancel_task") {
    const task = store.tasks.get(action.taskId);
    if (!task) return `no task ${action.taskId}`;
    if (isFinal(task.state)) return `task ${task.id} is ${task.state}`;
  }
  if (action.kind === "create_task" && action.agent === actor) {
    return "an agent cannot hand a task to itself";
  }
  return null;
}

/** How a task relates to a caller (ADR 0090). */
export type TaskRelation = "own" | "below" | "other";

/**
 * `own` when the caller created the task, `below` when it created a task
 * above it (the task is part of its work), `other` otherwise; null when
 * there is no such task.
 */
export function taskRelation(
  store: Pick<Repositories, "tasks">,
  taskId: string,
  caller: Caller,
): TaskRelation | null {
  const chain = store.tasks.chain(taskId);
  if (!chain[0]) return null;
  if (chain[0].requestedBy === caller) return "own";
  return chain.some((t) => t.requestedBy === caller) ? "below" : "other";
}

/** How a reply reached a task its caller did not create (ADR 0114); undefined for its own caller or the human. */
export function replyVia(
  store: Pick<Repositories, "tasks">,
  taskId: string,
  caller: Caller,
): string | undefined {
  if (caller === "human") return undefined;
  const relation = taskRelation(store, taskId, caller);
  if (relation === "below") {
    const above = store.tasks
      .chain(taskId)
      .find((t) => t.requestedBy === caller);
    return above ? `ancestor ${above.id}` : undefined;
  }
  return relation === "other" ? "manages_tasks" : undefined;
}

/**
 * The first message of a task, as its agent reads it. A named folder is shown
 * so the agent can name it again in the tasks it creates (ADR 0076).
 */
export const taskBody = (task: Task) =>
  `Task ${task.id} from ${task.requestedBy}:\n\n${
    task.workspace ? `Workspace: ${task.workspace}\n\n` : ""
  }${task.input}`;

/** What the caller reads when the task asks or ends. */
function callerBody(task: Task, question?: string): string {
  const head = `Task ${task.id} (${task.agent})`;
  if (question !== undefined) {
    return `${head} needs input:\n\n${question}\n\nAnswer with reply_task("${task.id}", ...).`;
  }
  if (task.state === "completed") {
    return `${head} completed:\n\n${task.result ?? ""}`;
  }
  if (task.state === "failed") return `${head} failed: ${task.error ?? ""}`;
  return `${head} was ${task.state}.`;
}

/**
 * Posts the task's news to an agent caller's inbox, in the thread it asked from.
 * `body` replaces the usual text (the first-timeout notice, ADR 0116).
 */
function notifyCaller(
  store: TaskOpsStore,
  task: Task,
  question?: string,
  body?: string,
): Envelope | null {
  if (!hasInbox(task.requestedBy)) return null;
  return store.enqueue({
    thread: task.replyThread ?? task.thread,
    from: task.agent,
    to: task.requestedBy,
    kind: "reply",
    ...(task.cause && { replyTo: task.cause, cause: task.cause }),
    body: body ?? callerBody(task, question),
    hops: 0,
  });
}

/** Moves a task if the machine allows it; a stale op (the task ended meanwhile) is skipped. */
function move(
  store: TaskOpsStore,
  id: string,
  state: TaskState,
  opts?: { result?: string; error?: string; question?: string },
): Task | null {
  const task = store.tasks.get(id);
  if (!task || !canMove(task.state, state)) return null;
  return store.tasks.setState(id, state, opts);
}

/**
 * Applies a committing turn's task ops. Runs inside the turn's transaction;
 * returns the messages it queued and the threads it cancelled.
 */
export function applyTaskOps(
  store: TaskOpsStore,
  ops: TaskOp[],
): { queued: Envelope[]; cancelled: CancelledThread[] } {
  const queued: Envelope[] = [];
  const cancelled: CancelledThread[] = [];
  const push = (m: Envelope | null) => {
    if (m) queued.push(m);
  };
  const failed: Task[] = [];
  for (const op of ops) {
    if (op.op === "create") {
      const task = store.tasks.create({
        id: op.id,
        agent: op.agent,
        requestedBy: op.requestedBy,
        input: op.input,
        ...(op.replyThread && { replyThread: op.replyThread }),
        ...(op.cause && { cause: op.cause }),
        ...(op.parentTaskId && { parentTaskId: op.parentTaskId }),
        ...(op.budgetUsd !== undefined && { budgetUsd: op.budgetUsd }),
        ...(op.workspace && { workspace: op.workspace }),
        ...(op.team && { team: op.team }),
      });
      push(
        store.enqueue({
          thread: task.thread,
          from: op.requestedBy,
          to: op.agent,
          kind: "task",
          ...(op.cause && { cause: op.cause }),
          ...(op.team && { team: op.team }),
          body: taskBody(task),
          hops: 0,
        }),
      );
    } else if (op.op === "update") {
      const task = move(
        store,
        op.taskId,
        op.state,
        op.state === "completed"
          ? { result: op.message }
          : op.state === "failed"
            ? { error: op.message }
            : { question: op.message },
      );
      if (task?.state === "failed") failed.push(task);
      else if (task) {
        // A message queued for this task's agent will not run: the task is
        // over (ADR 0146). Only those: what the turn sent to others, and the
        // thread's questions and approvals, stay. Done before the notice.
        let body: string | undefined;
        if (task.state === "completed") {
          const ids = store.cancelThread(
            task.thread,
            "task completed",
            task.agent,
          );
          const dropped = ids.length;
          if (dropped > 0) {
            cancelled.push({
              thread: task.thread,
              ids,
              approvals: [],
              questions: [],
            });
            body = `${callerBody(task)}\n\n(${dropped} queued ${dropped === 1 ? "message was" : "messages were"} not delivered: the task had completed.)`;
          }
        }
        push(
          notifyCaller(
            store,
            task,
            op.state === "input-required" ? op.message : undefined,
            body,
          ),
        );
      }
    } else if (op.op === "reply") {
      // A task already working only takes the message, for its next turn (ADR 0146).
      const current = store.tasks.get(op.taskId);
      const task =
        current?.state === "working"
          ? current
          : move(store, op.taskId, "working");
      if (task) {
        store.tasks.append(task.id, "message", {
          from: op.from,
          body: op.message,
          ...(op.via && { via: op.via }),
        });
        push(
          store.enqueue({
            thread: task.thread,
            from: op.from,
            to: task.agent,
            kind: "reply",
            ...(op.cause && { cause: op.cause }),
            body: op.message,
            hops: 0,
          }),
        );
      }
    } else {
      const why = op.reason ?? `canceled by ${op.by}`;
      const task = move(store, op.taskId, "canceled", { error: why });
      if (task) {
        const own = endThread(store, task.thread, why);
        if (changed(own)) cancelled.push(own);
        cancelled.push(...cancelSubtasks(store, task.id, op.reason));
        // Its requester may wait on it (ADR 0090). Only one that cancels it
        // from the thread the result would reach already knows.
        const knows =
          op.by === task.requestedBy && op.thread === task.replyThread;
        if (!knows) push(notifyCaller(store, task));
      }
    }
  }
  // After every op, so a subtask created later in the same turn ends too. The
  // notice goes last, so ending the thread cannot cancel it.
  for (const task of failed) {
    const own = endThread(store, task.thread, task.error ?? "failed");
    if (changed(own)) cancelled.push(own);
    cancelled.push(...cancelSubtasks(store, task.id));
    push(notifyCaller(store, task));
  }
  return { queued, cancelled };
}

/**
 * What a task that failed with nothing left to run takes with it: its thread's
 * waits and grants, and the tasks below. Runs inside the caller's transaction.
 */
function dismissFailed(
  store: TaskOpsStore,
  task: Task,
  why: string,
): CancelledThread[] {
  const waits = dismissThread(store, task.thread, why);
  const own = { thread: task.thread, ids: [], ...waits };
  return [...(changed(own) ? [own] : []), ...cancelSubtasks(store, task.id)];
}

/**
 * Cancels every task below `taskId` that is not final, and their queued and
 * running messages (ADR 0090). Their callers are not told: each caller is a
 * task above, which ended too. Runs inside the caller's transaction; returns
 * the threads it cancelled, for the running turns to be aborted.
 */
export function cancelSubtasks(
  store: TaskOpsStore,
  taskId: string,
  /** Their error, instead of `canceled with task <id>`. */
  reason?: string,
): CancelledThread[] {
  const out: CancelledThread[] = [];
  const why = reason ?? `canceled with task ${taskId}`;
  const seen = new Set([taskId]);
  const todo = [...store.tasks.children(taskId)];
  for (let task = todo.shift(); task; task = todo.shift()) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    todo.push(...store.tasks.children(task.id));
    if (isFinal(task.state)) continue;
    move(store, task.id, "canceled", { error: why });
    const ended = endThread(store, task.thread, why);
    if (changed(ended)) out.push(ended);
  }
  return out;
}

/** Whether the thread still has work queued or running. */
const busy = (store: TaskOpsStore, thread: string) =>
  store
    .threadMessages(thread)
    .some((m) => m.status === "queued" || m.status === "claimed");

/** The oldest question in the thread that waits on the human. */
const pendingQuestionIn = (store: TaskOpsStore, thread: string) =>
  store.questions.pending().find((q) => q.thread === thread);

/** The oldest approval in the thread that waits on the human. */
const pendingApprovalIn = (store: TaskOpsStore, thread: string) =>
  store.approvals.pending().find((a) => a.thread === thread);

/** Whether something in the thread waits on the human: a question or an approval. */
const waitsOnHuman = (store: TaskOpsStore, thread: string) =>
  pendingQuestionIn(store, thread) !== undefined ||
  pendingApprovalIn(store, thread) !== undefined;

/**
 * Why a reply to a working task cannot help: it waits on a question or an
 * approval that only the human answers (ADR 0144), or null.
 */
function whyHumanOnly(
  store: TaskOpsStore,
  task: Task,
  actor: Caller,
): string | null {
  const q = pendingQuestionIn(store, task.thread);
  if (q) {
    const relay = actor.startsWith("external:")
      ? `; relay your human's own answer with answer_question ${q.id}, which they confirm on the page unless they trust this session's relays`
      : "";
    return `task ${task.id} waits on a human question (${q.id}); only the human can answer it, on the page or with \`pnpm cli answer ${q.id} <option>\`${relay}`;
  }
  const a = pendingApprovalIn(store, task.thread);
  return a
    ? `task ${task.id} waits on an approval (${a.id}); only the human decides it, on the page or with \`pnpm cli approve ${a.id}\``
    : null;
}

/**
 * Whether the task waits on a task it created that is not final: its notice
 * will come back into the thread (ADR 0076).
 */
const waitsOnSubtask = (store: TaskOpsStore, task: Task) =>
  store.tasks.children(task.id).some((c) => !isFinal(c.state));

/** Whether a feature says the task waits on something of its own (ADR 0198). */
const heldByFeature = (store: Store, task: Task) =>
  registry.features.some((f) => f.holdsTask?.(store, task) ?? false);

/**
 * Adds what a run cost to the thread's task and every task above it (ADR 0067),
 * also for a run that did not commit (ADR 0192). Nothing outside a task.
 */
export function chargeTask(
  store: Transactional & Pick<Repositories, "tasks">,
  thread: string,
  costUsd: number | undefined,
): void {
  const id = taskIdOf(thread);
  if (!id || !costUsd) return;
  store.transaction(() => {
    for (const t of store.tasks.chain(id)) store.tasks.addCost(t.id, costUsd);
  });
}

/**
 * After a turn in a task's thread committed (inside its transaction, after
 * `complete`): records `run.done`, and when the thread has nothing left to do,
 * completes the task with the output of its own agent's turn (or fails it if
 * another agent's turn ended the thread). Returns the caller's notice, if any,
 * and what the failure dismissed, to announce after the commit.
 */
export function settleAfterCommit(
  store: Store,
  trigger: Envelope,
  agent: AgentId,
  output: string,
  /** What the turn cost; added to the task and every ancestor (ADR 0067). */
  costUsd?: number,
): { notice: Envelope | null; ended: CancelledThread[] } {
  const nothing = { notice: null, ended: [] };
  const task = taskOf(store, trigger);
  if (!task) return nothing;
  chargeTask(store, task.thread, costUsd);
  store.tasks.append(task.id, "run.done", {
    messageId: trigger.id,
    agent,
    status: "done",
  });
  const current = store.tasks.get(task.id) as Task;
  if (current.state !== "working") return nothing;
  if (
    busy(store, task.thread) ||
    waitsOnHuman(store, task.thread) ||
    waitsOnSubtask(store, current) ||
    heldByFeature(store, current)
  )
    return nothing;
  const quiet = `the thread went quiet after ${agent}'s turn, without an answer from ${task.agent}`;
  const done =
    agent === task.agent
      ? move(store, task.id, "completed", {
          result: output.trim() || "(no answer)",
        })
      : move(store, task.id, "failed", { error: quiet });
  if (!done) return nothing;
  const ended =
    done.state === "failed" ? dismissFailed(store, done, quiet) : [];
  return { notice: notifyCaller(store, done), ended };
}

/**
 * When a turn in a task's thread starts: the task is working, the run is
 * recorded. A task waiting for its caller's answer stays `input-required`:
 * only that answer (the `reply` op) resumes it, not a subtask's late notice,
 * so the turn that reads the notice cannot complete the task.
 */
export function taskRunStarted(store: TaskOpsStore, message: Envelope): void {
  const task = taskOf(store, message);
  if (!task) return;
  if (message.to === task.agent && task.state !== "input-required") {
    move(store, task.id, "working");
  }
  store.tasks.append(task.id, "run.started", {
    messageId: message.id,
    agent: message.to,
  });
}

/**
 * Fails a task and ends it as applyTaskOps ends a failed task: the thread,
 * the subtasks, then the caller's notice last. Runs inside the caller's
 * transaction; the notice and the cancelled threads are announced after it
 * commits. Nothing happens when the task cannot fail (it ended meanwhile).
 */
export function endFailedTask(
  store: TaskOpsStore,
  task: Task,
  error: string,
): { notice: Envelope | null; ended: CancelledThread[] } {
  const failed = move(store, task.id, "failed", { error });
  if (!failed) return { notice: null, ended: [] };
  const ended: CancelledThread[] = [];
  const own = endThread(store, task.thread, failed.error ?? error);
  if (changed(own)) ended.push(own);
  ended.push(...cancelSubtasks(store, task.id));
  return { notice: notifyCaller(store, failed), ended };
}

/**
 * Tells an agent caller its task was resumed after a stall, in the thread it
 * asked from (ADR 0117). Runs inside the caller's transaction; the caller emits
 * the returned message once it commits.
 */
export function notifyResumed(
  store: TaskOpsStore,
  task: Task,
  body: string,
): Envelope | null {
  return task.state === "working"
    ? notifyCaller(store, task, undefined, body)
    : null;
}

/**
 * When a turn in a task's thread did not commit. A released message that used
 * its last attempt is failed now rather than on the next claim, so the task
 * fails with its real error. When the thread has nothing left, the task fails.
 * A turn the runner's timer stopped (`timedOut`) is resumed once; the second
 * one fails the task even with attempts left (ADR 0116).
 */
export function settleAfterFailure(
  store: TaskOpsStore,
  message: Envelope,
  status: "released" | "failed" | "cancelled",
  error: string,
  events?: EventPublisher,
  timedOut = false,
): void {
  const task = taskOf(store, message);
  if (!task) return;
  const ended: CancelledThread[] = [];
  const notice = store.transaction(() => {
    const stored = store.get(message.id);
    const timeout = timedOut && status === "released";
    const count = timeout ? timeoutCount(store, task.id) + 1 : 0;
    // Resumed only when the message stays queued for another attempt. The
    // event is written either way: a failed task with one keeps its worktree.
    const resumed =
      count === 1 &&
      stored?.status === "queued" &&
      stored.attempts < store.maxAttempts;
    if (timeout) {
      store.tasks.append(task.id, "run.timeout", {
        messageId: message.id,
        agent: message.to,
        error,
        count,
        resumed,
      });
    }
    if (
      status === "released" &&
      stored?.status === "queued" &&
      (count >= 2 || stored.attempts >= store.maxAttempts)
    ) {
      store.fail(message.id, error);
    }
    store.tasks.append(task.id, "run.done", {
      messageId: message.id,
      agent: message.to,
      status,
      error,
    });
    if (count >= 2) {
      const out = endFailedTask(store, task, timedOutTwice(error));
      ended.push(...out.ended);
      return out.notice;
    }
    if (status === "cancelled" || busy(store, task.thread)) {
      return resumed && store.tasks.get(task.id)?.state === "working"
        ? notifyCaller(store, task, undefined, resumedBody(task, error))
        : null;
    }
    const failed = move(store, task.id, "failed", { error });
    if (failed) ended.push(...dismissFailed(store, failed, error));
    return failed ? notifyCaller(store, failed) : null;
  });
  emitCancelled({ ...(events && { events }) }, ended);
  if (notice) events?.emit({ type: "message_queued", message: notice });
}

/**
 * When the human cancels a task's thread (ADR 0058): the task is canceled,
 * an agent caller told, and the tasks below it canceled (ADR 0090). Returns
 * the subtasks' threads it cancelled.
 */
export function taskThreadCancelled(
  store: TaskOpsStore,
  thread: string,
  events?: EventPublisher,
): CancelledThread[] {
  const id = taskIdOf(thread);
  if (!id) return [];
  const { notice, subtasks } = store.transaction(() => {
    const task = move(store, id, "canceled", {
      error: "canceled by the human",
    });
    return {
      notice: task ? notifyCaller(store, task) : null,
      subtasks: cancelSubtasks(store, id),
    };
  });
  if (notice) events?.emit({ type: "message_queued", message: notice });
  return subtasks;
}

/** Stores each tool call made in a task's thread as a `tool.called` event. */
export function recordTaskToolCalls(
  store: TaskOpsStore,
  events: EventPublisher,
): () => void {
  return events.subscribe((e) => {
    if (e.type !== "tool_result") return;
    const message = store.get(e.messageId);
    const task = message && taskOf(store, message);
    if (!task) return;
    store.tasks.append(task.id, "tool.called", {
      agent: e.agent,
      name: e.call.name,
      ...(e.decision && {
        decision: e.decision.decision,
        rule: e.decision.rule,
      }),
      ...(e.parent && { parent: e.parent }),
    });
  });
}
