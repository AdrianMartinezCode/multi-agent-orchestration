import { useState } from "react";
import { api } from "../api.ts";
import {
  DIM_LABEL,
  findingsSource,
  NO_FINDINGS,
  newestFirst,
  RANGE_LABEL,
  RANGES,
  readEvalRange,
  sinceOf,
  tileText,
} from "../evals.ts";
import {
  filtered,
  isTeam,
  kpis,
  missing,
  paretoPoints,
  pluginOf,
  systemWeeks,
  teamOf,
  weakest,
} from "../evals-view.ts";
import { unseenVerdicts, useSeen } from "../evalsSeen.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import type { TeamView } from "../wire.ts";
import { FailureBars } from "./evals/FailureBars.tsx";
import { HeatLegend, HeatTable } from "./evals/HeatTable.tsx";
import { LabelQueue } from "./evals/LabelQueue.tsx";
import { ParetoPlot } from "./evals/ParetoPlot.tsx";
import { RateChart } from "./evals/RateChart.tsx";
import { ReportsList } from "./evals/ReportsList.tsx";
import { RunDetail } from "./evals/RunDetail.tsx";
import { RunsList } from "./evals/RunsList.tsx";
import { Tabs } from "./evals/Tabs.tsx";
import { Icon } from "./ui.tsx";

const SUBS = [
  ["", "Overview"],
  ["table", "Agents and teams"],
  ["trends", "Trends"],
  ["runs", "Runs"],
  ["labels", "Labels"],
  ["reports", "Reports"],
] as const;

type Props = {
  /** The sub-tab: `table`, `trends`, … (the second part of the address). */
  sub: string | null;
  /** What the sub-tab opens: the run id of `/evals/runs/<id>` (the third part). */
  detail?: string | null;
  query: Record<string, string> | undefined;
  teams: TeamView[];
  /** Each agent's name, by id. */
  names: Record<string, string>;
  onRoute: (r: Route) => void;
  /** The items that need the human, on the Labels sub-tab as in the nav. */
  toLabel?: number | undefined;
  /** The label queue's count of items still to label, for the nav. */
  onWaiting?: (n: number) => void;
  /** A label reached the server: the nav's count is read again. */
  onSent?: () => void;
};

/** `/evals`: scorecards of every agent and team, in sub-tabs (docs/design/evals). */
export function EvalsView({
  sub,
  detail = null,
  query,
  teams,
  names,
  onRoute,
  toLabel,
  onWaiting,
  onSent,
}: Props) {
  const range = readEvalRange(query?.range);
  const team = query?.team ?? "all";
  const source = query?.source ?? "all";
  const [tries, setTries] = useState(0);
  const [open, setOpen] = useState(false);
  const { data, error } = useFetched(
    () => api.evalScorecards({ since: sinceOf(range) }),
    `evals:${range}:${tries}`,
  );
  const found = useFetched(() => findingsSource.load(), "evals-findings");
  // Verdicts on the human's own reports they have not opened: the sub-tab's count.
  const mine = useFetched(() => api.evalReports(), "evals-reports-count");
  const seen = useSeen();
  const fresh = unseenVerdicts(mine.data?.reports ?? [], seen).length;
  const go = (next: {
    sub?: string | null;
    range?: string;
    team?: string;
    source?: string;
  }) => {
    const q = { range, team, source, ...next };
    const params = Object.fromEntries(
      Object.entries({ range: q.range, team: q.team, source: q.source }).filter(
        ([k, v]) => v !== (k === "range" ? "8w" : "all"),
      ),
    );
    const s = next.sub === undefined ? sub : next.sub;
    onRoute({
      view: "evals",
      id: s || null,
      ...(Object.keys(params).length > 0 && { query: params }),
    });
  };
  const nameOf = (t: string) =>
    isTeam(t)
      ? (teams.find((x) => `team:${x.id}` === t)?.name ?? t)
      : (names[t] ?? t);
  const cards = filtered(data?.scorecards ?? [], teams, { team, source });
  const absent = data
    ? missing(data.errors).filter(
        (m) =>
          filtered([{ target: m.target } as never], teams, { team, source })
            .length > 0,
      )
    : [];
  const plugins = [
    ...new Set(
      (data?.scorecards ?? []).flatMap((c) => pluginOf(c.target) ?? []),
    ),
  ];
  const current = SUBS.find(([id]) => id === (sub ?? ""))?.[0] ?? "";
  // Runs, labels and reports read their own endpoints, not the scorecards.
  const needsCards = ["", "table", "trends"].includes(current);
  const carried = query && Object.keys(query).length > 0 ? query : undefined;
  const days = { "4w": 28, "8w": 56, all: null }[range];
  const since =
    days === null
      ? null
      : new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = [
    ...teams.flatMap((t) => {
      const card = cards.find((c) => c.target === `team:${t.id}`);
      const members = cards.filter(
        (c) => !isTeam(c.target) && teamOf(c.target, teams)?.id === t.id,
      );
      return card || members.length
        ? [
            { target: `team:${t.id}`, name: t.name, ...(card && { card }) },
            ...members.map((c) => ({
              target: c.target,
              name: nameOf(c.target),
              card: c,
            })),
          ]
        : [];
    }),
    ...cards
      .filter((c) => !isTeam(c.target) && !teamOf(c.target, teams))
      .map((c) => ({ target: c.target, name: nameOf(c.target), card: c })),
    ...absent.map((m) => ({
      target: m.target,
      name: nameOf(m.target),
      why: `Profile "${m.name}" is missing: ${m.path}`,
    })),
  ];
  // Reports, proposals and failure labels come from one adapter (E4 serves none yet).
  const findings = found.data ?? NO_FINDINGS;
  const latest = newestFirst(
    findings.reports.filter((r) => r.kind === "review"),
  )[0];
  const waiting = findings.proposals.filter(
    (p) => p.outcome === "waiting for you",
  ).length;
  const tally = [...new Set(findings.proposals.map((p) => p.outcome))].map(
    (o) => `${findings.proposals.filter((p) => p.outcome === o).length} ${o}`,
  );
  const dots = paretoPoints(cards);
  const weak = weakest(cards);
  return (
    <div className="metrics-view evals-view">
      <div className="mx-controls">
        <h2>Evals</h2>
        <label className="mx-scope">
          <span>Team</span>
          <select value={team} onChange={(e) => go({ team: e.target.value })}>
            <option value="all">All teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            <option value="none">No team</option>
          </select>
        </label>
        <label className="mx-scope">
          <span>Source</span>
          <select
            value={source}
            onChange={(e) => go({ source: e.target.value })}
          >
            <option value="all">Core and plugins</option>
            <option value="core">Core</option>
            <option value="plugins">Plugins</option>
            {plugins.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <div className="mx-range" role="radiogroup" aria-label="Range">
          {RANGES.map((r) => (
            <label key={r} className={r === range ? "on" : undefined}>
              <input
                type="radio"
                name="evals-range"
                aria-label={RANGE_LABEL[r]}
                checked={r === range}
                onChange={() => go({ range: r })}
              />
              {RANGE_LABEL[r]}
            </label>
          ))}
        </div>
      </div>
      {needsCards && error !== "" && !data && (
        <div className="mx-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{`Couldn't load evals: ${error}.`}</p>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setTries((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {absent.length > 0 && (
        <div className="ev-notice" role="status">
          <p>
            {absent.length} agent{absent.length === 1 ? "" : "s"} can't be
            scored: missing profiles
          </p>
          <button
            type="button"
            className="btn secondary sm"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Show"}
          </button>
          {open && (
            <ul>
              {absent.map((m) => (
                <li key={m.target}>
                  {nameOf(m.target)}: profile "{m.name}" in{" "}
                  <code>{m.path}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Tabs
        label="Evals sections"
        className="ev-subtabs"
        idBase="evals"
        selected={current}
        onSelect={(id) => go({ sub: id })}
        tabs={SUBS.map(([id, label]) => ({
          id,
          label,
          ...(id === "labels" && toLabel && { count: toLabel }),
          ...(id === "reports" &&
            fresh > 0 && {
              alert: {
                text: String(fresh),
                label: `${fresh} new verdict${fresh === 1 ? "" : "s"}`,
              },
            }),
        }))}
      />
      {needsCards && !data && error === "" && (
        <div className="ev-skeletons" aria-busy="true">
          <p className="ev-visually-hidden">Loading evals…</p>
          <div className="ev-tiles">
            {[0, 1, 2].map((i) => (
              <div key={i} className="ev-skeleton tile" />
            ))}
          </div>
        </div>
      )}
      {data && current === "" && (
        <>
          <div className="ev-tiles">
            {kpis(cards, Date.now()).map((k) => (
              <section key={k.label} className="ev-tile" aria-label={k.label}>
                <p className="ev-tile-key">{k.label}</p>
                <p className="ev-tile-value">{k.value}</p>
                {k.change && <p className={`ev-delta ${k.tone}`}>{k.change}</p>}
                <p className="ev-tile-sub">
                  {k.sub}
                  {k.unclear && " · interval overlaps: no clear change"}
                </p>
              </section>
            ))}
          </div>
          <div className="mx-pair">
            <section className="ev-card" aria-label="Weakest dimensions">
              <h3>Weakest dimensions · lowest interval top, n ≥ 10</h3>
              {weak.length === 0 ? (
                <p className="ev-empty">No dimension has 10 tasks yet.</p>
              ) : (
                <ul className="ev-weak">
                  {weak.map((w) => (
                    <li key={`${w.target}-${w.dim}`}>
                      {nameOf(w.target)} · {DIM_LABEL[w.dim]}:{" "}
                      <strong>{tileText(w.rate, w.dim).value}</strong>{" "}
                      <span className="ev-tile-sub">
                        {tileText(w.rate, w.dim).sub}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="ev-card" aria-label="Latest review">
              <h3>Latest review</h3>
              {latest ? (
                <>
                  <button
                    type="button"
                    className="ev-link"
                    onClick={() => go({ sub: "reports" })}
                  >{`${latest.title} ›`}</button>
                  {tally.length > 0 && (
                    <p className="ev-tile-sub">{tally.join(" · ")}</p>
                  )}
                </>
              ) : (
                <p className="ev-empty">No review yet.</p>
              )}
              {waiting > 0 && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => go({ sub: "reports" })}
                >
                  Review proposals ({waiting})
                </button>
              )}
            </section>
          </div>
          <div className="mx-pair">
            <section
              className="ev-card"
              aria-label="Cost per success against success"
            >
              <h3>
                Cost per success against success · one point per agent, n ≥ 5
              </h3>
              <ParetoPlot
                dots={dots}
                seriesOf={(a) =>
                  Math.max(
                    teams.findIndex((t) => t.members.includes(a)),
                    0,
                  )
                }
                nameOf={nameOf}
                onOpen={onRoute}
              />
            </section>
            <section className="ev-card" aria-label="Failure taxonomy">
              <h3>Failure labels, all agents</h3>
              {findings.failures.length === 0 ? (
                <p className="ev-empty">No labelled failures yet.</p>
              ) : (
                <>
                  <FailureBars failures={findings.failures} />
                  <p className="ev-tile-sub">
                    From {findings.labelled} labelled tasks across{" "}
                    {findings.agents} agents.
                  </p>
                </>
              )}
            </section>
          </div>
        </>
      )}
      {data && current === "table" && (
        <>
          <HeatTable rows={rows} onOpen={onRoute} />
          <HeatLegend />
        </>
      )}
      {data && current === "trends" && (
        <>
          <section className="ev-card" aria-label="Whole system">
            <RateChart
              weeks={systemWeeks(cards)}
              dim="success"
              title="Pass rate by week · whole system"
            />
          </section>
          <div className="ev-small-multiples">
            {teams.map((t) => {
              const mine = cards.filter(
                (c) =>
                  !isTeam(c.target) && teamOf(c.target, teams)?.id === t.id,
              );
              return mine.length === 0 ? null : (
                <section key={t.id} className="ev-card" aria-label={t.name}>
                  <RateChart
                    weeks={systemWeeks(mine)}
                    dim="success"
                    title={t.name}
                  />
                </section>
              );
            })}
          </div>
        </>
      )}
      {current === "runs" &&
        (detail ? (
          <RunDetail
            id={detail}
            nameOf={nameOf}
            query={carried}
            onRoute={onRoute}
          />
        ) : (
          <RunsList
            keep={(r) =>
              filtered([{ target: r.target } as never], teams, { team, source })
                .length > 0 &&
              (since === null || r.startedAt >= since) &&
              (!query?.target || r.target === query.target)
            }
            nameOf={nameOf}
            query={carried}
            onRoute={onRoute}
          />
        ))}
      {current === "labels" && (
        <LabelQueue
          query={carried}
          nameOf={nameOf}
          onRoute={onRoute}
          {...(onWaiting && { onWaiting })}
          {...(onSent && { onSent })}
        />
      )}
      {current === "reports" && (
        <ReportsList
          findings={findings}
          nameOf={nameOf}
          reveal={query?.report}
        />
      )}
      {data && cards.length === 0 && ["table", "trends"].includes(current) && (
        <p className="ev-empty">No agent or team matches these filters.</p>
      )}
    </div>
  );
}
