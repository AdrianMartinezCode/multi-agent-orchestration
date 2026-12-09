import { money } from "../format.ts";
import { bytes, seconds, tokens } from "../metrics.ts";
import { percent } from "../metrics-view.ts";
import type { MetricsCells } from "../wire.ts";

type Cell = { label: string; value: string; sub?: string };

const cpu = (s: number) => `${Number(s.toFixed(1))} s CPU`;

/**
 * The summary's cost includes task-budget spend that no turn carries (ADR 0115);
 * say how much, from the rows, so the strip and the table below agree.
 */
function costNote(s: MetricsCells, rowCosts?: number[]): string | undefined {
  if (rowCosts === undefined) return undefined;
  const extra = s.costUsd - rowCosts.reduce((a, b) => a + b, 0);
  return extra >= 0.005
    ? `includes ${money(extra)} task spend not in the turns below`
    : undefined;
}

/** The seven cells of the strip, from a roll-up's summary and its rows' costs. */
export function summaryCells(s: MetricsCells, rowCosts?: number[]): Cell[] {
  const input = s.tokens.in + s.tokens.cached;
  const note = costNote(s, rowCosts);
  return [
    {
      label: "Cost",
      value:
        s.budgetUsd === undefined
          ? money(s.costUsd)
          : `${money(s.costUsd)} of ${money(s.budgetUsd)}`,
      ...(note && { sub: note }),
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
export function MetricsSummary({
  summary,
  rowCosts,
}: {
  summary: MetricsCells | null;
  /** The cost of each per-agent row, to explain a summary that is larger. */
  rowCosts?: number[];
}) {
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
      {summaryCells(summary, rowCosts).map((c) => (
        <div key={c.label} className="mx-cell">
          <span className="mx-k">{c.label}</span>
          <span className="mx-v num">{c.value}</span>
          {c.sub && <span className="mx-sub num">{c.sub}</span>}
        </div>
      ))}
    </section>
  );
}
