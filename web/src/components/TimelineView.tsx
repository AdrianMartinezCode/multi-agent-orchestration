import { clock, sameDay, stamp } from "../format.ts";
import type { Span, Timeline } from "../timeline.ts";

/** A span as a share of the track, clipped so a bar never runs past its edges. */
const place = (s: Span, from: number, total: number) => {
  const left = Math.min(Math.max(((s.start - from) / total) * 100, 0), 99);
  const width = Math.min(
    Math.max(((s.end - s.start) / total) * 100, 1),
    100 - left,
  );
  return { left: `${left}%`, width: `${width}%` };
};

/** How many labels the time axis carries, first and last included. */
const TICKS = 6;

/** Evenly spaced axis labels, in the page's one time format (format.ts); dated when the span crosses midnight. */
const ticks = (from: number, to: number) => {
  const label = sameDay(from, to) ? clock : stamp;
  return Array.from({ length: TICKS }, (_, i) => {
    const ms = from + ((to - from) * i) / (TICKS - 1);
    return { id: `tick-${i}`, text: label(ms) };
  });
};

/** One lane per agent: turn bars and a hatched gap while the human is waited for (ADR 0113). */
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
      <div className="tl-scale">
        {ticks(from, to).map((t) => (
          <span key={t.id}>{t.text}</span>
        ))}
      </div>
      <p className="hint">
        Bars are turns; the hatched gap is time waiting for you.
      </p>
    </div>
  );
}
