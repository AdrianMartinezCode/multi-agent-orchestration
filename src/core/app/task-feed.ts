// Task milestones as one-line text for watchers that cost context: an outside
// Claude Code session's monitor reads them as notifications (ADR 0070).

import type { Repositories } from "../../ports/store/store.ts";
import type { Caller, Task, TaskEvent } from "../../ports/store/task.ts";

const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * The line for one event, or null for events a terminal should not see
 * (tool calls, run starts and ends). Example:
 * `[researcher · t_42] completed: runs/t_42/report.md · $1.84`.
 */
export function milestoneLine(task: Task, e: TaskEvent): string | null {
  const head = `[${task.agent} · ${task.id}]`;
  const d = e.data;
  if (e.type === "task.state") {
    switch (d.state) {
      case "submitted":
        return `${head} submitted: ${clip(task.input, 80)}`;
      case "input-required":
        return `${head} input-required: "${clip(str(d.question), 200)}" (answer with reply_task)`;
      case "completed":
        return `${head} completed: ${clip(str(d.result), 160)} · $${task.costUsd.toFixed(2)}`;
      case "failed":
        return `${head} failed: ${clip(str(d.error), 160)}`;
      default:
        return `${head} ${String(d.state)}`;
    }
  }
  if (e.type === "subagent.started") {
    const what = str(d.description);
    return `${head} ${str(d.subagent)} started${what ? `: ${clip(what, 100)}` : ""}`;
  }
  if (e.type === "subagent.done") {
    const summary = str(d.summary);
    return `${head} ${str(d.subagent)} ${str(d.status)}${summary ? `: ${clip(summary, 120)}` : ""}`;
  }
  if (e.type === "run.timeout") {
    const what = clip(str(d.error), 120);
    if (d.count !== 1) return `${head} timed out again: ${what}`;
    // Events written before `resumed` existed have no flag: they were resumes.
    return d.resumed === false
      ? `${head} timed out, no attempts left: ${what}`
      : `${head} timed out, resumed once: ${what}`;
  }
  if (e.type === "run.stalled") {
    const what = clip(str(d.error), 120);
    return d.resumed === true
      ? `${head} stalled, resumed once: ${what}`
      : `${head} stalled: ${what}`;
  }
  return null;
}

/** Whether `caller` created the task or one above it. */
export function concerns(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  task: Task,
): boolean {
  return store.tasks.chain(task.id).some((t) => t.requestedBy === caller);
}

/** Milestone lines for `caller` after a store-wide cursor, and the next cursor. */
export function feedSince(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  cursor: number,
): { lines: string[]; cursor: number } {
  const events = store.tasks.eventsSince(cursor);
  const lines: string[] = [];
  const tasks = new Map<string, Task | null>();
  for (const e of events) {
    if (!tasks.has(e.taskId)) {
      const task = store.tasks.get(e.taskId);
      tasks.set(e.taskId, task && concerns(store, caller, task) ? task : null);
    }
    const task = tasks.get(e.taskId);
    const line = task && milestoneLine(task, e);
    if (line) lines.push(line);
  }
  return { lines, cursor: events.at(-1)?.cursor ?? cursor };
}
