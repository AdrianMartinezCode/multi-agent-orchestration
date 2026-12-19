import { useContext } from "react";
import { api } from "../../api.ts";
import {
  changeText,
  type EvalRun,
  type EvalRunView,
  MIN_N,
  pairedChange,
  passKText,
  pct,
  runBefore,
  runTotals,
  shortSha,
  stamp,
} from "../../evals.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import { RouteLink } from "../RouteLink.tsx";

type Row = {
  run: EvalRun;
  view: EvalRunView | null;
  first: boolean;
  before: EvalRunView | null;
};

type Props = {
  /** An agent id or `team:<id>`. */
  target: string;
  name: string;
  /** Where the cases live, for the empty state. */
  folder: string;
};

/** "Latest run per suite": one row per suite, from `GET /api/evals/runs?target=`. */
export function SuiteRuns({ target, name, folder }: Props) {
  const onOpen = useContext(OpenRouteContext);
  const { data, error } = useFetched(async (): Promise<Row[]> => {
    const { runs = [] } = await api.evalRuns(target);
    const latest = new Map<string, EvalRun>();
    for (const r of runs) if (!latest.has(r.suite)) latest.set(r.suite, r);
    return Promise.all(
      [...latest.values()].map(async (run) => {
        const prev = runBefore(runs, run);
        const [view, before] = await Promise.all([
          api.evalRun(run.id).catch(() => null),
          prev ? api.evalRun(prev.id).catch(() => null) : null,
        ]);
        return { run, view, first: !prev, before };
      }),
    );
  }, `suites:${target}`);
  return (
    <section className="ev-card" aria-label="Latest run per suite">
      <h3>Latest run per suite</h3>
      {error !== "" && !data ? (
        <p className="ev-empty">{`Couldn't load suite runs: ${error}.`}</p>
      ) : !data ? (
        <p className="ev-empty">Loading suite runs…</p>
      ) : data.length === 0 ? (
        <p className="ev-empty">
          <strong>No suite runs yet.</strong> Scores above come from {name}'s
          real tasks. To test it on fixed cases, add them in{" "}
          <code>{folder}</code> and run <code>pnpm cli evals run {target}</code>
          .
        </p>
      ) : (
        <>
          <div className="mx-table-wrap">
            <table className="mx-table ev-suites">
              <thead>
                <tr>
                  <th scope="col">Suite</th>
                  <th scope="col" className="num">
                    pass@1
                  </th>
                  <th scope="col" className="num">
                    pass^{data[0]?.run.trials}
                  </th>
                  <th scope="col">Against the run before</th>
                  <th scope="col" className="ev-when">
                    When
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map(({ run, view, first, before }) => {
                  const t = view && runTotals(view);
                  return (
                    <tr key={run.id}>
                      <th scope="row">
                        <RouteLink
                          to={{ view: "evals", id: "runs", sub: run.id }}
                          onOpen={onOpen}
                          className="ev-row-link"
                        >
                          {run.suite}
                        </RouteLink>{" "}
                        <span className="ev-chip">{run.kind}</span>
                        <br />
                        <span className="ev-run-id">
                          {run.id} · {shortSha(run.gitSha)}
                          {run.dirty ? " · dirty" : ""}
                        </span>
                      </th>
                      <td className="num">
                        {t ? (
                          <>
                            {t.n >= MIN_N && view?.passAt1 != null
                              ? `${pct(view.passAt1)}%`
                              : `${t.c} of ${t.n}`}
                            <br />
                            <span className="ev-cell-n">
                              {t.c}/{t.n}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num">
                        {t ? (
                          <>
                            {passKText(t.allPass, t.cases).value}
                            <br />
                            <span className="ev-cell-n">
                              {passKText(t.allPass, t.cases).sub}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {first
                          ? "first run"
                          : view && before
                            ? changeText(pairedChange(view, before))
                            : "—"}
                      </td>
                      <td className="ev-when">{stamp(run.startedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <RouteLink
            to={{ view: "evals", id: "runs", query: { target } }}
            onOpen={onOpen}
            className="ev-open-task"
          >
            All runs ›
          </RouteLink>
        </>
      )}
    </section>
  );
}
