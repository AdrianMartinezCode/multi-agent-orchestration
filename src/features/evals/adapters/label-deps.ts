// What the label functions need, from a server's stack or a CLI command: the
// store, the clock, the ids, and the rubrics of the project (`evals/rubrics/`).
import { systemClock } from "../../../adapters/system/clock.ts";
import { systemIds } from "../../../adapters/system/ids.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { Store } from "../../../ports/store/store.ts";
import type { LabelDeps } from "../app/labels.ts";
import { loadRubrics } from "./rubrics.ts";

export function labelDeps(
  deps: {
    store: Pick<Store, "evals">;
    definitions: Pick<Definitions, "root">;
  } & Partial<Pick<LabelDeps, "ids" | "clock">>,
): LabelDeps {
  return {
    store: deps.store.evals,
    ids: deps.ids ?? systemIds,
    clock: deps.clock ?? systemClock,
    // Read on each call, so a rubric added since the server started counts.
    hasRubric: (name) =>
      loadRubrics(deps.definitions.root.definitionsDir).rubrics.has(name),
  };
}
