import { money } from "./format.ts";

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
