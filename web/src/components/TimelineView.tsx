import type { Span, Timeline } from "../timeline.ts";

const place = (s: Span, from: number, total: number) => ({
  left: `${((s.start - from) / total) * 100}%`,
  width: `${Math.max(((s.end - s.start) / total) * 100, 1)}%`,
});

/** One lane per agent: turn bars and a hatched gap while the human is waited for (ADR 0110). */
export function TimelineView({ timeline }: { timeline: Timeline }) {
  const { lanes, from, to } = timeline;
  if (lanes.length === 0) return <p className="empty">No turns yet.</p>;
  const total = Math.max(to - from, 1);
  return (
    <div className="timeline">
      {lanes.map((l) => (
        <div key={l.agent} className="tl-lane">
          <span className="tl-who">{l.agent}</span>
          <div className="tl-track">
            {l.waits.map((w) => (
              <span
                key={w.start}
                className="tl-wait"
                style={place(w, from, total)}
                title="waiting for you"
              />
            ))}
            {l.bars.map((b) => (
              <span
                key={b.start}
                className="tl-bar"
                style={place(b, from, total)}
                title={`${((b.end - b.start) / 1000).toFixed(0)} s`}
              />
            ))}
          </div>
        </div>
      ))}
      <p className="hint">
        Bars are turns; the hatched gap is time waiting for you.
      </p>
    </div>
  );
}
