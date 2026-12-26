// A task's event log → the tree the Tasks view draws (ADR 0070): the task,
// its runs (one per turn in its thread), and each run's subagents.
import type { Task, TaskEvent } from "./wire.ts";

export type SubagentRow = {
  key: string;
  type: string;
  description?: string;
  status: "running" | string;
  summary?: string;
};

export type RunRow = {
  messageId: string;
  agent: string;
  status: "running" | "done" | "released" | "failed" | "cancelled" | string;
  error?: string;
  subagents: SubagentRow[];
};

/** A task detail as `GET /api/tasks/:id` returns it. */
export type TaskDetail = {
  task: Task;
  events: TaskEvent[];
  children: Task[];
  chain: Task[];
};

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Runs in order, with their subagents; events may arrive more than once. */
export function runsOf(events: TaskEvent[]): RunRow[] {
  const runs: RunRow[] = [];
  const seen = new Set<number>();
  const open = () =>
    runs.findLast((r) => r.status === "running") ?? runs.at(-1);
  for (const e of events) {
    if (seen.has(e.seq)) continue;
    seen.add(e.seq);
    const d = e.data;
    if (e.type === "run.started") {
      runs.push({
        messageId: str(d.messageId) ?? String(e.seq),
        agent: str(d.agent) ?? "?",
        status: "running",
        subagents: [],
      });
    } else if (e.type === "run.done") {
      const run = runs.find((r) => r.messageId === d.messageId);
      if (run) {
        run.status = str(d.status) ?? "done";
        const error = str(d.error);
        if (error) run.error = error;
      }
    } else if (e.type === "subagent.started") {
      const run = open();
      if (!run) continue;
      const description = str(d.description);
      run.subagents.push({
        key: str(d.toolUseId) ?? `seq-${e.seq}`,
        type: str(d.subagent) ?? "subagent",
        status: "running",
        ...(description && { description }),
      });
    } else if (e.type === "subagent.done") {
      const key = str(d.toolUseId);
      const row =
        runs.flatMap((r) => r.subagents).find((s) => s.key === key) ??
        open()?.subagents.findLast(
          (s) => s.status === "running" && s.type === d.subagent,
        );
      if (!row) continue;
      row.status = str(d.status) ?? "completed";
      const summary = str(d.summary);
      if (summary) row.summary = summary;
    }
  }
  return runs;
}

/** The state event an input-required task waits on: its last one. */
const waitingOn = (events: TaskEvent[]) => {
  const last = events.findLast((e) => e.type === "task.state");
  return last?.data.state === "input-required" ? last : undefined;
};

/** The question an input-required task waits on. */
export function questionOf(events: TaskEvent[]): string | undefined {
  return str(waitingOn(events)?.data.question);
}

/** What a reply names, so it cannot answer a newer question. */
export function askedOf(events: TaskEvent[]): number | undefined {
  return waitingOn(events)?.seq;
}

/** Merges streamed events into a detail, ignoring ones it already has. */
export function withEvents(detail: TaskDetail, more: TaskEvent[]): TaskDetail {
  const last = detail.events.at(-1)?.seq ?? 0;
  const fresh = more.filter((e) => e.seq > last);
  if (fresh.length === 0) return detail;
  let task = detail.task;
  for (const e of fresh) {
    if (e.type !== "task.state") continue;
    const state = e.data.state as Task["state"];
    const result = str(e.data.result);
    const error = str(e.data.error);
    task = {
      ...task,
      state,
      ...(result && { result }),
      ...(error && { error }),
    };
  }
  return { ...detail, task, events: [...detail.events, ...fresh] };
}

export { money } from "./format.ts";
