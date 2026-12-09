import { money } from "./format.ts";
import type { Task } from "./wire.ts";

const FINAL = new Set(["completed", "failed", "canceled", "cancelled"]);

/** What an agent's costliest open task has spent, against that task's limit. */
export function openTaskSpend(
  tasks: Task[],
  agent: string,
): { spent: number; max?: number } | undefined {
  const open = tasks
    .filter((t) => t.agent === agent && !FINAL.has(t.state))
    .sort((a, b) => b.costUsd - a.costUsd)[0];
  if (!open) return undefined;
  return {
    spent: open.costUsd,
    ...(open.budgetUsd !== undefined && { max: open.budgetUsd }),
  };
}

/** From this share of the limit a meter says "near limit" (ADR 0110). */
export const NEAR = 0.8;

export type Meter = { pct: number; near: boolean; text: string };

/** Spent of a limit as a bar width and words; null when there is no limit. */
export function meter(spent: number, max: number | undefined): Meter | null {
  if (max === undefined || !(max > 0)) return null;
  const near = spent / max >= NEAR - 1e-9;
  return {
    pct: Math.min(100, Math.round((spent / max) * 100)),
    near,
    text: `${money(spent)} of ${money(max)}${near ? " · near limit" : ""}`,
  };
}
