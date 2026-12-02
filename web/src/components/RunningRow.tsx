import { bytes, context, seconds, tokens } from "../metrics.ts";
import type { LiveUse } from "../model.ts";

/** A running turn's metrics as a table row (ADR 0053). */
export function RunningRow({ use: { thread, metrics: m } }: { use: LiveUse }) {
  return (
    <tr>
      <td>{thread ?? "?"}</td>
      <td>{context(m) ?? "—"}</td>
      <td>
        {tokens(m.inputTokens + m.cachedTokens)} in · {tokens(m.outputTokens)}{" "}
        out
      </td>
      <td>
        {m.rssBytes !== undefined ? bytes(m.rssBytes) : "—"}
        {m.peakRssBytes !== undefined && ` (peak ${bytes(m.peakRssBytes)})`}
      </td>
      <td>
        {m.cpuSeconds !== undefined ? `${m.cpuSeconds.toFixed(1)} s` : "—"}
      </td>
      <td>{seconds(m.durationMs)}</td>
    </tr>
  );
}
