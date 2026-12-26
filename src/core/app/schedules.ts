// Schedules (ADR 0038): when a schedule is due, and firing it as a message.

import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Ids } from "../../ports/ids.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { Repositories, Transactional } from "../../ports/store/store.ts";
import type { Schedule } from "../domain/sources.ts";
import { newThread } from "./post.ts";

const MINUTE = 60_000;
const UNIT_MS = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };

/**
 * The first time after `last` the schedule is due. Interval schedules are due
 * one period after `last`. Day schedules with `at` are due at the first local
 * HH:MM after `last`, plus `n - 1` days.
 */
export function nextDue(schedule: Schedule, last: Date): Date {
  const { every, at } = schedule;
  if (!at) return new Date(last.getTime() + every.n * UNIT_MS[every.unit]);
  const next = new Date(last);
  // The hour is set again on each day: one the clock change skips moves it.
  const addDays = (days: number) => {
    next.setDate(next.getDate() + days);
    next.setHours(at.hour, at.minute, 0, 0);
  };
  addDays(0);
  if (next <= last) addDays(1);
  addDays(every.n - 1);
  return next;
}

export type FireDeps = {
  store: Pick<MessageQueue, "enqueue"> &
    Transactional &
    Pick<Repositories, "schedules">;
  definitions: Definitions;
  events?: EventPublisher;
  warn: (line: string) => void;
  clock: Clock;
  ids: Ids;
};

/**
 * Fires every due schedule once, as a `tell` from `schedule:<name>` in a new
 * thread. Its body is the human's own text, so it does not taint the thread
 * (ADR 0189). A schedule seen for the first time starts its clock now without
 * firing. One firing however many slots were missed: `last` becomes `now`.
 */
export function fireDueSchedules(
  deps: FireDeps,
  schedules: Schedule[],
  now: Date = new Date(deps.clock.now()),
): number {
  const { store } = deps;
  let fired = 0;
  for (const schedule of schedules) {
    const last = store.schedules.lastFired(schedule.name);
    if (last === null) {
      store.schedules.setFired(schedule.name, now.toISOString());
      continue;
    }
    if (now < nextDue(schedule, new Date(last))) continue;
    if (!deps.definitions.hasAgent(schedule.to)) {
      deps.warn(
        `schedule ${schedule.name}: unknown agent '${schedule.to}', skipped`,
      );
      store.schedules.setFired(schedule.name, now.toISOString());
      continue;
    }
    const message = store.transaction(() => {
      store.schedules.setFired(schedule.name, now.toISOString());
      return store.enqueue({
        thread: newThread(deps.ids),
        from: `schedule:${schedule.name}`,
        to: schedule.to,
        kind: "tell",
        body: schedule.body,
        hops: 0,
      });
    });
    deps.events?.emit({ type: "message_queued", message });
    fired++;
  }
  return fired;
}
