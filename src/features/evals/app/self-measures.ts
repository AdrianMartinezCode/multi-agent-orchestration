// Reads the self-measures of the evals team (ADR 0162 §7) from the store, for
// `get_self_measures` and `pnpm cli evals self`. The arithmetic is in
// domain/self-measures.ts.
import { type SelfMeasures, selfMeasures } from "../domain/self-measures.ts";
import type { EvalsStore } from "../ports/store.ts";
import { calibrationRows } from "./labels.ts";

export type SelfMeasuresDeps = {
  store: Pick<
    EvalsStore,
    "listProposals" | "findings" | "runCosts" | "labels" | "judgedItems"
  >;
  /** The cases that exist, for the `source:` each one names. */
  cases: () => { source?: string }[];
};

/** The measures since `since` (an ISO time), or over everything recorded. */
export function readSelfMeasures(
  deps: SelfMeasuresDeps,
  opts: { since?: string } = {},
): SelfMeasures {
  const { store } = deps;
  const { since } = opts;
  return selfMeasures({
    proposals: store
      .listProposals()
      .filter((p) => since === undefined || p.createdAt >= since),
    findings: store.findings({ ...(since !== undefined && { since }) }),
    calibration: calibrationRows({ store }),
    caseSources: deps.cases().flatMap((c) => (c.source ? [c.source] : [])),
    runCosts: store.runCosts(since),
  });
}
