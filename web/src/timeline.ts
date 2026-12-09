import { rowThread, type UiState } from "./model.ts";

export type Span = { start: number; end: number };
export type Lane = { agent: string; bars: Span[]; waits: Span[] };
export type Timeline = { lanes: Lane[]; from: number; to: number };

/** A turn with no recorded duration still shows as a sliver. */
const MIN_MS = 1000;

/** One lane per agent: a bar per turn, a gap while something waits for the human. */
export function timelineLanes(
  state: UiState,
  thread: string,
  now: number,
): Timeline {
  const lanes = new Map<string, Lane>();
  const lane = (agent: string) => {
    const l = lanes.get(agent) ?? { agent, bars: [], waits: [] };
    lanes.set(agent, l);
    return l;
  };
  for (const r of state.rows) {
    if (r.type !== "turn" || rowThread(state, r) !== thread) continue;
    const end = Date.parse(r.at);
    const ms = Math.max(r.turn.metrics?.durationMs ?? 0, MIN_MS);
    lane(r.turn.agent).bars.push({ start: end - ms, end });
  }
  if (lanes.size === 0) return { lanes: [], from: 0, to: 0 };
  for (const w of [...state.questions, ...state.approvals]) {
    if (w.thread !== thread) continue;
    lane(w.agent).waits.push({ start: Date.parse(w.createdAt), end: now });
  }
  const all = [...lanes.values()].flatMap((l) => [...l.bars, ...l.waits]);
  return {
    lanes: [...lanes.values()],
    from: Math.min(...all.map((s) => s.start)),
    to: Math.max(...all.map((s) => s.end)),
  };
}
