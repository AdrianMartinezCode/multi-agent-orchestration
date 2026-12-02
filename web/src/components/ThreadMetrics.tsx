import { useEffect, useState } from "react";
import { api } from "../api.ts";
import {
  bytes,
  context,
  contextShare,
  liveLine,
  seconds,
  tokens,
  usd,
} from "../metrics.ts";
import type { LiveUse } from "../model.ts";
import type { InstanceMetrics } from "../wire.ts";

type Props = {
  thread: string;
  /** Bumped when turns finish, so the totals are fetched again. */
  version: number;
  /** This thread's running turns, from live events. */
  live: (LiveUse & { agent: string })[];
  /** Omitted where the metrics are the panel's default view. */
  onClose?: () => void;
  onError: (e: unknown) => void;
};

/**
 * What each agent instance in the thread used over all its turns, idle or
 * not, with any running turn's live numbers (ADR 0057).
 */
export function ThreadMetrics({
  thread,
  version,
  live,
  onClose,
  onError,
}: Props) {
  const [rows, setRows] = useState<InstanceMetrics[] | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let alive = true;
    api.threadMetrics(thread).then(
      (r) => alive && setRows(r),
      (e) => alive && onError(e),
    );
    return () => {
      alive = false;
    };
  }, [thread, version]);

  const agents = [
    ...(rows ?? []).map((r) => r.agent),
    ...live.map((l) => l.agent),
  ].filter((a, i, all) => all.indexOf(a) === i);

  return (
    <section
      className="side-view thread-metrics"
      aria-label={`metrics of ${thread}`}
    >
      <div className="side-head">
        <h3>Metrics</h3>
        {onClose && (
          <button type="button" className="btn ghost sm" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      <p className="hint">
        Per agent in this thread: totals over its turns, and where its context
        stands after the last one.
      </p>
      {rows === null && <p className="hint">Loading…</p>}
      {rows !== null && agents.length === 0 && (
        <p className="hint">No turns yet.</p>
      )}
      {agents.map((agent) => {
        const r = rows?.find((x) => x.agent === agent);
        const running = live.filter((l) => l.agent === agent);
        const share = r?.last && contextShare(r.last);
        return (
          <section
            key={agent}
            className="instance"
            aria-label={`${agent} in ${thread}`}
          >
            <h4>
              {agent}
              <span className="meta">
                {" "}
                {r ? `${r.turns} turn${r.turns === 1 ? "" : "s"}` : ""}
                {running.length > 0 ? " · running" : ""}
              </span>
            </h4>
            {running.map((u) => (
              <p key={u.messageId} className="meta">
                now: {liveLine(u.metrics)}
              </p>
            ))}
            {r && r.measured > 0 ? (
              <table className="kv">
                <tbody>
                  {r.last && context(r.last) && (
                    <tr>
                      <th>context</th>
                      <td>
                        {share !== undefined && (
                          <meter
                            className="ctx-bar"
                            aria-label="context used"
                            min={0}
                            max={1}
                            value={share}
                          />
                        )}{" "}
                        {context(r.last)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <th>tokens</th>
                    <td>
                      {tokens(r.inputTokens)} in · {tokens(r.cachedTokens)}{" "}
                      cached · {tokens(r.outputTokens)} out
                    </td>
                  </tr>
                  {r.costUsd !== undefined && (
                    <tr>
                      <th>cost</th>
                      <td>{usd(r.costUsd)}</td>
                    </tr>
                  )}
                  <tr>
                    <th>time</th>
                    <td>{seconds(r.durationMs)}</td>
                  </tr>
                  {r.cpuSeconds !== undefined && (
                    <tr>
                      <th>CPU</th>
                      <td>{r.cpuSeconds.toFixed(1)} s</td>
                    </tr>
                  )}
                  {r.peakRssBytes !== undefined && (
                    <tr>
                      <th>peak memory</th>
                      <td>{bytes(r.peakRssBytes)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              r && (
                <p className="hint">
                  No metrics stored (turns from before metrics were kept).
                </p>
              )
            )}
            {r && r.measured > 0 && r.measured < r.turns && (
              <p className="hint">
                {r.turns - r.measured} older turn(s) without metrics.
              </p>
            )}
          </section>
        );
      })}
    </section>
  );
}
