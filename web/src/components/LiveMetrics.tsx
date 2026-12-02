import { contextShare, liveLine } from "../metrics.ts";
import type { LiveUse } from "../model.ts";

/** One line per running turn: a context bar and its numbers (ADR 0053). */
export function LiveMetrics({ uses }: { uses: LiveUse[] }) {
  if (uses.length === 0) return null;
  return (
    <ul className="live-metrics" aria-label="running turns">
      {uses.map((u) => {
        const share = contextShare(u.metrics);
        return (
          <li key={u.messageId}>
            {share !== undefined && (
              <meter
                className="ctx-bar"
                aria-label="context used"
                min={0}
                max={1}
                value={share}
              />
            )}
            <span className="meta">
              {uses.length > 1 && u.thread ? `${u.thread}: ` : ""}
              {liveLine(u.metrics)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
