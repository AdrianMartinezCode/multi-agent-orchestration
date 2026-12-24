// Which verdicts on the human's own reports they have read (ADR 0173: the human
// gets no other notice). It is kept in this browser; the server has no field.
import { useMemo, useSyncExternalStore } from "react";
import type { EvalReportView } from "../../src/contract/evals.ts";

export const SEEN_KEY = "evals.seenReports";
const KEEP = 200;

const listeners = new Set<() => void>();
let memory = "[]";

const read = (): string => {
  try {
    return localStorage.getItem(SEEN_KEY) ?? "[]";
  } catch {
    return memory;
  }
};

const parse = (raw: string): string[] => {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
};

/** The ids of the reports whose verdict was read. */
export const seenIds = (): Set<string> => new Set(parse(read()));

/** Remembers that the verdict of a report was read (the last 200 are kept). */
export function markSeen(id: string): void {
  const ids = parse(read());
  if (ids.includes(id)) return;
  const next = JSON.stringify([...ids, id].slice(-KEEP));
  memory = next;
  try {
    localStorage.setItem(SEEN_KEY, next);
  } catch {
    // storage is off: the page remembers until it reloads
  }
  for (const l of listeners) l();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => e.key === SEEN_KEY && onChange();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The seen ids, live: a verdict read anywhere updates every view that uses this. */
export function useSeen(): Set<string> {
  const raw = useSyncExternalStore(subscribe, read);
  return useMemo(() => new Set(parse(raw)), [raw]);
}

/** A verdict the human has not read: their own report, closed, not yet opened. */
export const isUnseen = (r: EvalReportView, seen: Set<string>): boolean =>
  r.reporter === "human" && r.status === "closed" && !seen.has(r.id);

export const unseenVerdicts = (
  reports: EvalReportView[],
  seen: Set<string>,
): EvalReportView[] => reports.filter((r) => isUnseen(r, seen));
