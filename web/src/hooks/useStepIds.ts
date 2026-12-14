import { useEffect, useState } from "react";
import { api } from "../api.ts";

// The step ids of each workflow, read once per page load: a thread or task row
// carries the step's id only, and the chip's "2/5" needs the workflow's list.
// Rows share one request per workflow, so a long list does not fetch per row.
//
// An adaptive workflow has no list of its own: its folder is a library of up to
// eight steps and each run's plan picks some of them. There the list is the
// plan of the run the chip is for (`task`), read from the same detail; a run
// whose plan the first read does not hold (it was stored later) is looked for
// once more, and a chip with no run shows no place rather than a wrong one.
type Steps = {
  ids: string[];
  /** Step ids of each run's plan, by task id; only for an adaptive workflow. */
  plans: Map<string, string[]> | undefined;
};
type Entry = { read: Promise<Steps>; reread: boolean };
const known = new Map<string, Entry>();

/** The plans in an adaptive workflow's `kindView`, or undefined for any other kind. */
function plansOf(kindView: unknown): Map<string, string[]> | undefined {
  const v = kindView as
    | { library?: unknown; plans?: { task: string; steps: { id: string }[] }[] }
    | null
    | undefined;
  if (!v || !Array.isArray(v.library) || !Array.isArray(v.plans)) {
    return undefined;
  }
  return new Map(v.plans.map((p) => [p.task, p.steps.map((s) => s.id)]));
}

function load(name: string, reread = false): Entry {
  const cur = known.get(name);
  if (cur && !reread) return cur;
  const entry: Entry = {
    reread,
    read: api.workflow(name).then(
      (w) => ({
        ids: w.steps.map((s) => s.id),
        plans: plansOf(w.kindView),
      }),
      (e) => {
        if (known.get(name) === entry) known.delete(name); // tried again by the next chip
        throw e;
      },
    ),
  };
  known.set(name, entry);
  return entry;
}

async function stepsFor(
  name: string,
  task: string | undefined,
): Promise<string[] | undefined> {
  let entry = load(name);
  let steps = await entry.read;
  if (steps.plans && task && !steps.plans.has(task) && !entry.reread) {
    const latest = known.get(name);
    entry = latest && latest !== entry ? latest : load(name, true);
    steps = await entry.read;
  }
  return steps.plans ? (task ? steps.plans.get(task) : undefined) : steps.ids;
}

/** For tests: forget what was read. */
export function clearStepIds(): void {
  known.clear();
}

/**
 * The step ids of `workflow` in order, or undefined while they load, when the
 * workflow cannot be read, when it is adaptive and `task` has no plan, or when
 * `enabled` is false (nothing is fetched). `task` is the run the chip is for.
 */
export function useStepIds(
  workflow: string,
  enabled: boolean,
  task?: string,
): string[] | undefined {
  const key = `${workflow}\u0000${task ?? ""}`;
  const [ids, setIds] = useState<{ of: string; ids: string[] }>();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    stepsFor(workflow, task).then(
      (s) => alive && s && setIds({ of: key, ids: s }),
      () => {}, // the chip keeps its words without a place
    );
    return () => {
      alive = false;
    };
  }, [workflow, enabled, task, key]);
  return ids?.of === key ? ids.ids : undefined;
}
