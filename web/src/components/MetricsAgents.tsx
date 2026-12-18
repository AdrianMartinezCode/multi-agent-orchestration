import { Fragment, useContext, useState } from "react";
import { api } from "../api.ts";
import { money, when } from "../format.ts";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import { useFetched } from "../hooks/useFetched.ts";
import { bytes, seconds, tokens } from "../metrics.ts";
import { contextText } from "../metrics-view.ts";
import type { MetricsRow, MetricsTurnRow } from "../wire.ts";
import { AgentOrigin } from "./OriginChip.tsx";
import { RouteLink } from "./RouteLink.tsx";
import { Icon } from "./ui.tsx";

const COLUMNS: { name: string; title?: string; num?: boolean }[] = [
  { name: "Agent" },
  { name: "Model" },
  { name: "Turns", num: true },
  { name: "Failed", num: true },
  { name: "Fallbacks", num: true },
  { name: "Tokens", title: "in / cached / out", num: true },
  { name: "Cost", num: true },
  { name: "p95 turn", num: true },
  { name: "Context now" },
  { name: "Memory · CPU", num: true },
];

const dash = "—";
const modelOf = (r: MetricsRow) =>
  r.configured ?? (r.models.length > 0 ? r.models.join(", ") : dash);
const memoryOf = (r: MetricsRow) =>
  r.peakRssBytes === undefined && r.cpuSeconds === undefined
    ? dash
    : [
        r.peakRssBytes !== undefined && bytes(r.peakRssBytes),
        r.cpuSeconds !== undefined && `${Number(r.cpuSeconds.toFixed(1))} s`,
      ]
        .filter(Boolean)
        .join(" · ");

function Context({ row }: { row: MetricsRow }) {
  const c = row.context;
  const share = c?.window ? Math.min(1, c.used / c.window) : undefined;
  return (
    <span className="mx-ctx">
      <span className="num">{contextText(c)}</span>
      {share !== undefined && (
        <span className="mx-ctx-bar" aria-hidden="true">
          {/* a 2 px minimum so a small share still shows */}
          <span style={{ width: `max(2px, ${(share * 100).toFixed(1)}%)` }} />
        </span>
      )}
    </span>
  );
}

/** Attempts of a turn; a turn that went through with none counted reads "ok", not "0 attempts". */
function attemptsText(t: MetricsTurnRow): string {
  const tries =
    t.attempts === 0 && !t.failed
      ? "ok"
      : `${t.attempts} attempt${t.attempts === 1 ? "" : "s"}`;
  return `${t.failed ? "failed · " : ""}${tries}${t.fallbacks > 0 ? ` · ${t.fallbacks} fallback` : ""}`;
}

/** The headings of a turn row's seven values, in the grid's own columns. */
const TURN_HEADS = [
  "When",
  "Model",
  "Attempts",
  "Tokens",
  "Cost",
  "Time",
  "Context",
];

/**
 * A heading for one value of a turn row. The heading line above the rows is
 * hidden from screen readers (it would be read as a row), so each value carries
 * its own: visually hidden on a wide screen, shown on a phone, where the
 * heading line is gone.
 */
const Key = ({ name }: { name: string }) => (
  <span className="mx-turn-k">{name} </span>
);

function TurnRow({ t }: { t: MetricsTurnRow }) {
  const open = useContext(OpenRouteContext);
  return (
    <li className={`mx-turn${t.failed ? " failed" : ""}`}>
      <RouteLink
        to={{ view: "threads", id: t.thread }}
        onOpen={open}
        className="num"
        title="Open the transcript"
      >
        <Key name="When" />
        {when(t.at)}
      </RouteLink>
      <span className="mx-turn-model">
        <Key name="Model" />
        {t.model ?? dash}
      </span>
      <span className="num">
        <Key name="Attempts" />
        {attemptsText(t)}
      </span>
      <span className="num">
        <Key name="Tokens" />
        {t.tokens
          ? `${tokens(t.tokens.in)} / ${tokens(t.tokens.cached)} / ${tokens(t.tokens.out)}`
          : dash}
      </span>
      <span className="num">
        <Key name="Cost" />
        {t.costUsd === undefined ? dash : money(t.costUsd)}
      </span>
      <span className="num">
        <Key name="Time" />
        {t.durationMs === undefined ? dash : seconds(t.durationMs)}
      </span>
      <span className="num">
        <Key name="Context" />
        {contextText(t.context)}
      </span>
      {t.error && <span className="mx-turn-error">{t.error}</span>}
    </li>
  );
}

/** The turns of one agent in the range, newest first, each linking to its transcript. */
function Turns({
  agent,
  thread,
  since,
}: {
  agent: string;
  thread: string | undefined;
  since: string;
}) {
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(
    () =>
      api.metricsTurns({
        agent,
        ...(thread !== undefined && { thread }),
        since,
      }),
    `turns:${agent}:${thread ?? ""}:${since}:${tries}`,
  );
  if (error !== "" && data === null) {
    return (
      <div className="mx-error" role="alert">
        <Icon.Alert size={16} aria-hidden="true" />
        <p>{`Could not load turns: ${error}`}</p>
        <button
          type="button"
          className="btn secondary"
          onClick={() => setTries((n) => n + 1)}
        >
          Try again
        </button>
      </div>
    );
  }
  if (data === null) {
    return (
      <div className="mx-skeletons" aria-busy="true">
        <span className="skeleton" />
        <span className="skeleton short" />
      </div>
    );
  }
  if (data.rows.length === 0) return <p className="empty">No turns.</p>;
  return (
    <ul className="mx-turns" aria-label={`Turns of ${agent}`}>
      <li className="mx-turn mx-turn-head" aria-hidden="true">
        {TURN_HEADS.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </li>
      {data.rows.map((t) => (
        <TurnRow key={`${t.message}:${t.at}`} t={t} />
      ))}
    </ul>
  );
}

/** The per-agent table; a row opens that agent's turns under it. */
export function MetricsAgents({
  rows,
  since,
  thread,
}: {
  rows: MetricsRow[];
  since: string;
  /** The scope's thread, when it is one: the turns are limited to it. */
  thread: string | undefined;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="mx-agents" aria-labelledby="mx-per-agent">
      <h3 id="mx-per-agent">Per agent</h3>
      <p className="hint">
        Select a row for its turns. Tokens: in / cached / out.
      </p>
      {rows.length === 0 && (
        <p className="empty">No agents ran in this range.</p>
      )}
      <div className="mx-table-wrap" hidden={rows.length === 0}>
        <table className="mx-table" aria-label="Per agent">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th
                  key={c.name}
                  scope="col"
                  title={c.title}
                  className={c.num ? "num" : undefined}
                >
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const expanded = open === r.key;
              return (
                <Fragment key={r.key}>
                  <tr className={expanded ? "open" : undefined}>
                    <th scope="row">
                      <button
                        type="button"
                        className="mx-agent"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? null : r.key)}
                      >
                        <Icon.Details
                          size={14}
                          className="mx-chev"
                          aria-hidden="true"
                        />
                        <span>{r.key}</span>
                        <AgentOrigin id={r.key} />
                      </button>
                    </th>
                    <td className="mx-model">{modelOf(r)}</td>
                    <td className="num">{r.turns}</td>
                    <td className={`num${r.failedTurns > 0 ? " bad" : ""}`}>
                      {r.failedTurns}
                    </td>
                    <td className="num">{r.fallbacks}</td>
                    <td className="num">
                      {`${tokens(r.tokens.in)} / ${tokens(r.tokens.cached)} / ${tokens(r.tokens.out)}`}
                    </td>
                    <td className="num">{money(r.costUsd)}</td>
                    <td className="num">{seconds(r.durationMs.p95)}</td>
                    <td>
                      <Context row={r} />
                    </td>
                    <td className="num">{memoryOf(r)}</td>
                  </tr>
                  {expanded && (
                    <tr className="mx-expand">
                      <td colSpan={COLUMNS.length}>
                        <Turns agent={r.key} thread={thread} since={since} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
