import type { EvalLabellingState, EvalLabellingView } from "../../evals.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";

const STATES = [
  [undefined, "All"],
  ["needs_human", "Needs you"],
  ["failed", "Failed"],
  ["working", "Working"],
  ["queued", "Queued"],
  ["labelled", "Labelled"],
] as const;

export const readState = (
  raw: string | undefined,
): EvalLabellingState | undefined => STATES.find(([s]) => s === raw)?.[0];

/** `/evals/labels` with a state, or without one for All; the rubric stays. */
export const labelsRoute = (
  query: Record<string, string> | undefined,
  state: EvalLabellingState | undefined,
): Route => {
  const { state: _, ...rest } = query ?? {};
  const q = state ? { ...rest, state } : rest;
  return {
    view: "evals",
    id: "labels",
    ...(Object.keys(q).length > 0 && { query: q }),
  };
};

export function StateFilter({
  query,
  counts,
  onRoute,
}: {
  query: Record<string, string> | undefined;
  counts: EvalLabellingView["counts"];
  onRoute: (r: Route) => void;
}) {
  const current = readState(query?.state);
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <nav className="ev-states" aria-label="Show items by state">
      {STATES.map(([state, words]) => {
        const n = state ? counts[state] : all;
        const tone = n > 0 && state ? ` ${state}` : "";
        return (
          <RouteLink
            key={words}
            to={labelsRoute(query, state)}
            onOpen={onRoute}
            current={state === current}
            className={`ev-state${tone}`}
          >
            {words} <strong>{n}</strong>
          </RouteLink>
        );
      })}
    </nav>
  );
}
