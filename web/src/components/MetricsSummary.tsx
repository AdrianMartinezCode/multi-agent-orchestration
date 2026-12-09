import { money } from "../format.ts";
import { bytes, seconds, tokens } from "../metrics.ts";
import { percent } from "../metrics-view.ts";
import type { MetricsCells } from "../wire.ts";

type Cell = { label: string; value: string; sub?: string };

const cpu = (s: number) => `${Number(s.toFixed(1))} s CPU`;

/** The seven cells of the strip, from a roll-up's summary. */
export function summaryCells(s: MetricsCells): Cell[] {
  const input = s.tokens.in + s.tokens.cached;
  return [
    {
      label: "Cost",
      value:
        s.budgetUsd === undefined
          ? money(s.costUsd)
          : `${money(s.costUsd)} of ${money(s.budgetUsd)}`,
    },
    {
      label: "Turns",
      value: String(s.turns),
      sub: `${s.agents} agent${s.agents === 1 ? "" : "s"}`,
    },
    {
      label: "Failed turns",
      value: `${s.failedTurns} · ${percent(s.failedTurns, s.turns)}`,
    },
    {
      label: "Fallbacks",
      value: `${s.fallbacks} of ${s.attempts} attempts`,
    },
    {
      label: "Tokens",
      value: `${tokens(s.tokens.in)} in · ${percent(s.tokens.cached, input)} cached`,
      sub: `${tokens(s.tokens.out)} out`,
    },
    {
      label: "Turn time",
      value: `p50 ${seconds(s.durationMs.p50)} · p95 ${seconds(s.durationMs.p95)}`,
    },
    {
      label: "Peak memory",
      value:
        [
          s.peakRssBytes !== undefined && bytes(s.peakRssBytes),
          s.cpuSeconds !== undefined && cpu(s.cpuSeconds),
        ]
          .filter(Boolean)
          .join(" · ") || "—",
    },
  ];
}

/** One bordered row of seven cells; two columns on a phone. A skeleton while loading. */
export function MetricsSummary({ summary }: { summary: MetricsCells | null }) {
  if (summary === null) {
    return (
      <div className="mx-summary skeleton-row" aria-busy="true">
        {Array.from({ length: 7 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
          <div key={i} className="mx-cell">
            <span className="skeleton" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <section className="mx-summary" aria-label="Summary">
      {summaryCells(summary).map((c) => (
        <div key={c.label} className="mx-cell">
          <span className="mx-k">{c.label}</span>
          <span className="mx-v num">{c.value}</span>
          {c.sub && <span className="mx-sub num">{c.sub}</span>}
        </div>
      ))}
    </section>
  );
}
