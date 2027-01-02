import { useContext, useState } from "react";
import { api } from "../../api.ts";
import {
  DIM_LABEL,
  devLabels,
  doubleSince,
  type EvalRange,
  type EvalScorecard,
  efficiencyChange,
  humanChecked,
  MIN_DEV_LABELS,
  profileProblem,
  RANGE_LABEL,
  RANGES,
  RATE_DIMS,
  type RateDim,
  rateFrom,
  rubricLabel,
  sinceOf,
  weeksBefore,
} from "../../evals.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import { formatRoute } from "../../route.ts";
import { Icon } from "../ui.tsx";
import { BehaviourReports } from "./BehaviourReports.tsx";
import { DimTile } from "./DimTile.tsx";
import { RateChart } from "./RateChart.tsx";
import { ReportForm, useReportForm } from "./ReportForm.tsx";
import { SuiteRuns } from "./SuiteRuns.tsx";

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

const money = (v: number | null) => (v === null ? "—" : `$${v.toFixed(2)}`);
const num = (v: number | null, unit = "") =>
  v === null ? "—" : `${Number(v.toFixed(1))}${unit}`;

/** The extra facts a tile prints after its interval. */
function extras(dim: RateDim, w: EvalScorecard["total"]): string[] {
  const out: string[] = [];
  if (dim === "success" && w.canceled > 0) out.push(`${w.canceled} canceled`);
  if (dim === "rating" && w.rating && w.rating.n > 0)
    out.push(
      `${w.rating.good} good · ${w.rating.mixed} mixed · ${w.rating.bad} bad`,
    );
  if (dim === "policy" && w.policy)
    out.push(
      `${w.policy.denials} denial${w.policy.denials === 1 ? "" : "s"}, ${w.policy.retries} ${w.policy.retries === 1 ? "retry" : "retries"}`,
    );
  return out;
}

type Props = {
  /** An agent id or `team:<id>`. */
  target: string;
  /** The name to show in sentences. */
  name: string;
};

/**
 * The Evals tab of an agent or a team: tiles, the weekly chart, efficiency (or
 * collaboration) and the suites. From `GET /api/evals/scorecards?target=`.
 */
export function AgentEvals({ target, name }: Props) {
  const team = target.startsWith("team:");
  const report = useReportForm(target);
  const [range, setRange] = useState<EvalRange>("8w");
  const [dim, setDim] = useState<RateDim>("success");
  const [tries, setTries] = useState(0);
  const [filed, setFiled] = useState(0);
  const [at, setAt] = useState(Date.now());
  const { data, error } = useFetched(async () => {
    const [now, before] = await Promise.all([
      api.evalScorecards({
        target,
        ...(sinceOf(range) && { since: sinceOf(range) }),
      }),
      doubleSince(range)
        ? api.evalScorecards({ target, since: doubleSince(range) as string })
        : Promise.resolve(null),
    ]);
    setAt(Date.now());
    return { now, before, range };
  }, `evals:${target}:${range}:${tries}`);
  const retry = () => setTries((n) => n + 1);
  // The labels behind each judge tile: how many dev labels its rubric has.
  const open = useContext(OpenRouteContext);
  const judges = useFetched(
    data?.now.scorecards[0]?.total.judged ? api.evalCalibration : null,
    `evals-cal:${target}:${tries}:${data ? 1 : 0}`,
  );
  const calibration = Array.isArray(judges.data) ? judges.data : [];

  if (error !== "" && !data) {
    return (
      <div className="mx-error" role="alert">
        <Icon.Alert size={16} aria-hidden="true" />
        <p>{`Couldn't load evals: ${error}.`}</p>
        <button type="button" className="btn secondary" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="ev-skeletons" aria-busy="true">
        <p className="ev-visually-hidden">Loading evals…</p>
        <div className="ev-tiles">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ev-skeleton tile" />
          ))}
        </div>
        <div className="ev-skeleton chart" />
      </div>
    );
  }
  // Reports do not depend on a scorecard: the button, the form and the list
  // show with or without one.
  const reportButton = (
    <button type="button" className="btn secondary sm" {...report.trigger}>
      Report behaviour
    </button>
  );
  const reportForm = report.open && (
    <ReportForm
      key={target}
      target={target}
      targetName={name}
      takeFocus={report.takeFocus}
      onClose={report.onClose}
      onSent={() => setFiled((n) => n + 1)}
    />
  );
  const reports = (
    <BehaviourReports target={target} nameOf={() => name} refresh={filed} />
  );
  const card = data.now.scorecards[0];
  if (!card) {
    const problem = profileProblem(data.now.errors, target);
    return (
      <div className="ev-drawer">
        {problem ? (
          <div className="ev-notice" role="status">
            <p>
              <strong>
                Can't score {name}: profile "{problem.name}" is missing.
              </strong>{" "}
              Add <code>agentbus/evals/profiles/{problem.name}.md</code>, or
              change <code>eval_profile</code> in <code>{problem.path}</code>.
            </p>
            <button type="button" className="btn secondary sm" onClick={retry}>
              Retry
            </button>
          </div>
        ) : (
          <p className="hint">No scorecard for {name}.</p>
        )}
        <div className="ev-bar">{reportButton}</div>
        {reportForm}
        {reports}
      </div>
    );
  }
  const has = (d: string) => card.dimensions.includes(d);
  const dims = RATE_DIMS.filter((d) => has(d));
  const weeklyOf = (d: RateDim) =>
    card.weeks.flatMap((w) => (w[d] ? [w[d]] : []));
  const eff = card.total.efficiency;
  const change = efficiencyChange(
    eff ?? null,
    weeksBefore(data.before?.scorecards[0]?.weeks ?? [], data.range, at),
  );
  const collab = card.total.collaboration;
  const folder = `agentbus/${team ? "teams" : "agents"}/${team ? target.slice(5) : target}/evals/regression/`;
  return (
    <div className="ev-drawer">
      <div className="ev-bar">
        <span className="ev-chip">{card.profile}</span>
        <span className="ev-bar-text">
          {card.versions.length} version{card.versions.length === 1 ? "" : "s"}{" "}
          in range · last scored {clock(at)}
        </span>
        {reportButton}
        <div className="mx-range" role="radiogroup" aria-label="Range">
          {RANGES.map((r) => (
            <label key={r} className={r === range ? "on" : undefined}>
              <input
                type="radio"
                name={`ev-range-${target}`}
                aria-label={RANGE_LABEL[r]}
                checked={r === range}
                onChange={() => setRange(r)}
              />
              {RANGE_LABEL[r]}
            </label>
          ))}
        </div>
      </div>
      {/* A range that failed to load leaves the last one's numbers: say which. */}
      {error !== "" && data.range !== range && (
        <div className="mx-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{`Couldn't load evals: ${error}. Showing ${RANGE_LABEL[data.range]}.`}</p>
          <button type="button" className="btn secondary" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      {reportForm}
      {reports}
      <div className={`ev-tiles${team ? " two" : ""}`}>
        {(team ? dims.filter((d) => d === "success") : dims).map((d) => (
          <DimTile
            key={d}
            dim={d}
            label={DIM_LABEL[d]}
            rate={card.total[d] ?? rateFrom(0, 0)}
            weekly={weeklyOf(d)}
            extra={extras(d, card.total)}
          />
        ))}
        {!team &&
          Object.entries(card.total.judged ?? {}).map(([d, j]) => {
            const labelQueue = {
              view: "evals",
              id: "labels",
              query: { rubric: j.rubric },
            } as const;
            return (
              <DimTile
                key={d}
                dim={d}
                label={rubricLabel(d)}
                grader="judge"
                rate={j}
                weekly={card.weeks.flatMap((w) =>
                  w.judged?.[d] ? [w.judged[d]] : [],
                )}
                {...(!humanChecked(j) && {
                  uncalibrated: {
                    labels: devLabels(calibration, j.rubric),
                    needed: MIN_DEV_LABELS,
                    to: formatRoute(labelQueue),
                  },
                  onLabel: () => open(labelQueue),
                })}
              />
            );
          })}
        {team && (
          <DimTile
            dim="passk"
            label="pass^k"
            grader="code"
            rate={rateFrom(0, 0)}
            extra={["no suite runs yet"]}
          />
        )}
      </div>
      <section className="ev-card" aria-label="Pass rate by week">
        <RateChart
          weeks={card.weeks}
          dim={dim}
          dims={dims}
          onDim={setDim}
          versions={card.versions}
        />
      </section>
      {eff && (
        <section className="ev-card" aria-label="Efficiency">
          <h3>
            Efficiency · vs the {data.range === "4w" ? 4 : 8} weeks before
          </h3>
          <dl className="ev-cells">
            {(
              [
                ["Cost per success", money(eff.costPerSuccessUsd), change.cost],
                ["Turns per task", num(eff.turnsPerTask), change.turns],
                [
                  "Tool calls per task",
                  num(eff.toolCallsPerTask),
                  change.tools,
                ],
                ["Median time", num(eff.medianWallSeconds, " s"), change.time],
              ] as const
            ).map(([label, value, delta]) => (
              <div key={label} className="ev-cell">
                <dt>{label}</dt>
                <dd>{value}</dd>
                {delta && (
                  <dd className={`ev-delta ${delta.tone}`}>{delta.text}</dd>
                )}
              </div>
            ))}
          </dl>
        </section>
      )}
      {team && collab && (
        <section className="ev-card" aria-label="Collaboration, per task">
          <h3>Collaboration, per task</h3>
          <dl className="ev-cells">
            {(
              [
                ["Subtasks", num(collab.subtasksPerTask)],
                ["Rework", num(collab.reworkPerTask)],
                ["Questions to you", num(collab.questionsPerTask)],
                ["Cost", money(eff?.costPerSuccessUsd ?? null)],
                ...(collab.meanDepth !== null
                  ? [["Depth", num(collab.meanDepth)]]
                  : []),
                ...(collab.approvalsPerTask !== null &&
                collab.approvalsPerTask > 0
                  ? [["Approvals", num(collab.approvalsPerTask)]]
                  : []),
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="ev-cell">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <SuiteRuns target={target} name={name} folder={folder} />
    </div>
  );
}
