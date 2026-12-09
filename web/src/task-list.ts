import type { Task } from "./wire.ts";

export const FILTERS = [
  { id: "open", label: "Open" },
  { id: "needs-you", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
] as const;
export type Filter = (typeof FILTERS)[number]["id"];

const OPEN = ["submitted", "working", "input-required"];
const DONE = ["completed", "failed", "canceled"];

const MATCH: Record<Filter, (t: Task) => boolean> = {
  open: (t) => OPEN.includes(t.state),
  "needs-you": (t) => t.state === "input-required",
  working: (t) => t.state === "working" || t.state === "submitted",
  done: (t) => DONE.includes(t.state),
  all: () => true,
};

export const filterCounts = (tasks: Task[]): Record<Filter, number> =>
  Object.fromEntries(
    FILTERS.map((f) => [f.id, tasks.filter(MATCH[f.id]).length]),
  ) as Record<Filter, number>;

export type TaskRow = { task: Task; depth: number };

/** Tasks passing the filter: input-required first, subtasks under their parent. */
export function taskTree(tasks: Task[], filter: Filter): TaskRow[] {
  const shown = tasks.filter(MATCH[filter]);
  const ids = new Set(shown.map((t) => t.id));
  const kids = new Map<string, Task[]>();
  const roots: Task[] = [];
  for (const t of shown) {
    if (t.parentTaskId && ids.has(t.parentTaskId)) {
      kids.set(t.parentTaskId, [...(kids.get(t.parentTaskId) ?? []), t]);
    } else roots.push(t);
  }
  const first = (t: Task) => (t.state === "input-required" ? 0 : 1);
  roots.sort((a, b) => first(a) - first(b));
  const out: TaskRow[] = [];
  const walk = (t: Task, depth: number) => {
    out.push({ task: t, depth });
    for (const k of kids.get(t.id) ?? []) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return out;
}

export type Part = { code: boolean; text: string };

/** Text with `backtick` spans split out, so they render as code. */
export function splitCode(text: string): Part[] {
  const parts: Part[] = [];
  const re = /`([^`\n]+)`/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last)
      parts.push({ code: false, text: text.slice(last, m.index) });
    parts.push({ code: true, text: m[1] ?? "" });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ code: false, text: text.slice(last) });
  return parts;
}
