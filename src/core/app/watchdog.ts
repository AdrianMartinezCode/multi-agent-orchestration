// A task whose message sits queued and unclaimed, or claimed with no progress,
// for too long is resumed once or failed, so it is never left `working`
// forever (ADR 0117).

import type { Clock } from "../../ports/clock.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { ActiveMessage, MessageQueue } from "../../ports/store/queue.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { Task } from "../../ports/store/task.ts";
import { taskIdOf } from "../domain/task.ts";
import type { CancelRegistry } from "./cancel.ts";
import { emitCancelled } from "./dismiss.ts";
import { endFailedTask, notifyResumed, type TaskOpsStore } from "./tasks.ts";

/** Minutes without progress before a task counts as stalled; above the runners' 15-minute turn timer (ADR 0116). */
export const STALL_MINUTES_DEFAULT = 20;

const MINUTE = 60_000;

type WatchdogStore = TaskOpsStore &
  Pick<MessageQueue, "activeBefore" | "release">;

export type WatchdogDeps = {
  store: WatchdogStore;
  cancels: CancelRegistry;
  events?: EventPublisher;
  /** The limit in ms; 0 turns the watchdog off. */
  stallMs: number;
  /** Turns the dispatcher runs at once: a full house is a fair wait. */
  parallel: number;
  /** While true the dispatcher claims nothing on purpose: a fair wait too. */
  holding?: () => boolean;
  clock: Clock;
};

/**
 * `silent`: claimed, with no model call or tool result for the limit.
 * `unclaimed`: queued for the limit while its agent is idle and a slot is free.
 */
export type StallKind = "silent" | "unclaimed";

export type Stalled = {
  message: ActiveMessage;
  task: Task;
  kind: StallKind;
  minutes: number;
};

/** What the task fails with after the stall's own text. */
export const stalledError = (kind: StallKind, minutes: number): string =>
  kind === "unclaimed"
    ? `queued ${minutes} min without being claimed`
    : `no progress for ${minutes} min`;

/** What an agent caller reads when its task was resumed after a stall. */
export const stalledResumedBody = (task: Task, error: string): string =>
  `Task ${task.id} (${task.agent}) stalled (${error}) and was resumed once. Nothing to do; it fails if it stalls again.`;

/** Resumes the task has used: timeouts and stalls that put the message back in the queue. */
function resumesUsed(
  store: Pick<Repositories, "tasks">,
  taskId: string,
): number {
  const timeouts = store.tasks
    .eventsOfType(taskId, "run.timeout")
    // Events written before `resumed` existed have no flag: they were resumes.
    .filter((e) => e.data.resumed !== false);
  const stalls = store.tasks
    .eventsOfType(taskId, "run.stalled")
    .filter((e) => e.data.resumed === true);
  return timeouts.length + stalls.length;
}

/**
 * The messages of working tasks that stalled at `nowMs`. A task still
 * `submitted` is a fair wait at `max_concurrent_tasks`, as is an agent busy
 * with another message, every slot taken or a dispatcher on hold.
 */
export function findStalled(deps: WatchdogDeps, nowMs: number): Stalled[] {
  const { store, cancels, stallMs } = deps;
  // Everything queued or claimed: an agent's other claimed message may be recent.
  const active = store.activeBefore(new Date(nowMs + 1000).toISOString());
  const claimedBy = new Set(
    active.filter((m) => m.status === "claimed").map((m) => m.to),
  );
  const holding = deps.holding?.() ?? false;
  const out: Stalled[] = [];
  for (const message of active) {
    const id = taskIdOf(message.thread);
    const task = id ? store.tasks.get(id) : null;
    if (task?.state !== "working") continue;
    if (message.status === "claimed") {
      // A claim with no turn in this process counts as silent from its claim.
      const beat =
        cancels.lastBeat(message.id) ?? Date.parse(message.updatedAt);
      if (nowMs - beat > stallMs) {
        out.push({
          message,
          task,
          kind: "silent",
          minutes: Math.floor((nowMs - beat) / MINUTE),
        });
      }
    } else if (
      message.status === "queued" &&
      !holding &&
      nowMs - Date.parse(message.updatedAt) > stallMs &&
      !claimedBy.has(message.to) &&
      cancels.size < deps.parallel
    ) {
      out.push({
        message,
        task,
        kind: "unclaimed",
        minutes: Math.floor((nowMs - Date.parse(message.updatedAt)) / MINUTE),
      });
    }
  }
  return out;
}

/**
 * Resumes a silent message once (shared with timeouts), else fails the task
 * with `stalled: …`; either way records `run.stalled` and tells an agent
 * caller. The worktree is kept (ADR 0117).
 */
export function actOnStalled(deps: WatchdogDeps, stalled: Stalled[]): void {
  const { store, cancels, events } = deps;
  for (const { message, kind, minutes } of stalled) {
    const error = stalledError(kind, minutes);
    const outcome = store.transaction(() => {
      // An earlier stall in this list may have ended this one.
      const current = store.get(message.id);
      const task = store.tasks.get(taskIdOf(message.thread) ?? "");
      if (current?.status !== message.status || task?.state !== "working") {
        return null;
      }
      const resume =
        kind === "silent" &&
        current.attempts < store.maxAttempts &&
        resumesUsed(store, task.id) === 0;
      const event = {
        messageId: message.id,
        agent: message.to,
        kind,
        error,
        minutes,
        resumed: resume,
      };
      if (resume) {
        // A turn in this process is aborted below and releases the message
        // itself once it has wound down; releasing here would let the
        // dispatcher claim it again while the old turn still runs. Only an
        // orphaned claim has no turn to do it.
        if (cancels.lastBeat(message.id) === undefined) {
          store.release(message.id, error);
        }
        store.tasks.append(task.id, "run.stalled", event);
        return {
          notice: notifyResumed(store, task, stalledResumedBody(task, error)),
          ended: [],
        };
      }
      store.tasks.append(task.id, "run.stalled", event);
      store.fail(message.id, error);
      return endFailedTask(store, task, `stalled: ${error}`);
    });
    if (!outcome) continue;
    // A resumed turn's runner releases its claim; a failed one finds the
    // message no longer claimed and reports `cancelled`.
    cancels.abort([message.id], `stalled: ${error}`);
    emitCancelled({ ...(events && { events }), cancels }, outcome.ended);
    if (outcome.notice) {
      events?.emit({ type: "message_queued", message: outcome.notice });
    }
  }
}

/** Finds and acts on what stalled at `nowMs`; returns what it found. */
export function checkStalled(
  deps: WatchdogDeps,
  nowMs: number = deps.clock.now(),
): Stalled[] {
  const stalled = findStalled(deps, nowMs);
  actOnStalled(deps, stalled);
  return stalled;
}

/**
 * Checks on the clock's interval (it does not keep the process alive) of the
 * shorter of a minute and a quarter of the limit. Returns the stop function;
 * with `stallMs` 0 nothing starts.
 */
export function startWatchdog(deps: WatchdogDeps): () => void {
  if (deps.stallMs <= 0) return () => {};
  return deps.clock.every(Math.min(MINUTE, deps.stallMs / 4), () => {
    try {
      checkStalled(deps);
    } catch (err) {
      process.stderr.write(`watchdog: ${String(err)}\n`);
    }
  });
}
