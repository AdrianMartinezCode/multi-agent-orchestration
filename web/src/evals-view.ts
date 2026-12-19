// What the /evals page computes from the scorecards: filters, the KPIs of this
// week against last, the weakest dimensions, the Pareto points. Pure, so a test
// can read it without a page.

import {
  DIM_LABEL,
  type EvalProblem,
  type EvalRate,
  type EvalScorecard,
  type EvalWeek,
  MIN_N,
  pct,
  RATE_DIMS,
  type RateDim,
  rateFrom,
  repoRelative,
} from "./evals.ts";
import type { TeamView } from "./wire.ts";

export const isTeam = (target: string) => target.startsWith("team:");
/** The plugin an agent or team id comes from (`audio.mixer`), or null for core's. */
export const pluginOf = (id: string): string | null =>
  id.replace(/^team:/, "").includes(".")
    ? (id.replace(/^team:/, "").split(".")[0] ?? null)
    : null;

/** The team an agent is in, or undefined. */
export const teamOf = (agent: string, teams: TeamView[]) =>
  teams.find((t) => t.members.includes(agent));

export type Filters = { team: string; source: string };

/** The scorecards the Team and Source selects keep. */
export function filtered(
  cards: EvalScorecard[],
  teams: TeamView[],
  { team, source }: Filters,
): EvalScorecard[] {
  return cards.filter((c) => {
    const plugin = pluginOf(c.target);
    const okSource =
      source === "all" ||
      (source === "core"
        ? plugin === null
        : source === "plugins"
          ? plugin !== null
          : plugin === source);
    const id = isTeam(c.target) ? c.target.slice(5) : null;
    const mine = id ? teams.find((t) => t.id === id) : teamOf(c.target, teams);
    const okTeam =
      team === "all" || (team === "none" ? !mine : mine?.id === team);
    return okSource && okTeam;
  });
}

/** Monday of the UTC week of `ms`, as `YYYY-MM-DD`. */
export function weekStart(ms: number): string {
  const d = new Date(ms);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back),
  )
    .toISOString()
    .slice(0, 10);
}
const shift = (week: string, days: number) =>
  new Date(Date.parse(`${week}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** The sum of one rate dimension of every agent in one week. Teams are left out: their tasks are the agents' too. */
export function sumWeek(
  cards: EvalScorecard[],
  dim: "success" | "rating",
  week: string,
): EvalRate {
  let pass = 0;
  let n = 0;
  for (const c of cards) {
    if (isTeam(c.target)) continue;
    const r = c.weeks.find((w) => w.week === week)?.[dim];
    if (r) {
      pass += r.pass;
      n += r.n;
    }
  }
  return rateFrom(pass, n);
}

/** Cost per success of a week, weighted by each agent's successes. */
export function costWeek(cards: EvalScorecard[], week: string): number | null {
  let cost = 0;
  let wins = 0;
  for (const c of cards) {
    if (isTeam(c.target)) continue;
    const w = c.weeks.find((x) => x.week === week);
    const per = w?.efficiency?.costPerSuccessUsd;
    if (w?.success && per != null && w.success.pass > 0) {
      cost += per * w.success.pass;
      wins += w.success.pass;
    }
  }
  return wins === 0 ? null : cost / wins;
}

export type Kpi = {
  label: string;
  value: string;
  /** "+4 pts vs last week (77%)", or none when last week has no data. */
  change: string | null;
  tone: "good" | "bad" | "flat";
  sub: string;
  unclear: boolean;
};

const overlaps = (a: EvalRate, b: EvalRate) =>
  a.low !== null &&
  a.high !== null &&
  b.low !== null &&
  b.high !== null &&
  a.low <= b.high &&
  b.low <= a.high;

function rateKpi(label: string, now: EvalRate, last: EvalRate): Kpi {
  const has = now.rate !== null;
  const delta =
    has && last.rate !== null
      ? (now.rate as number) - (last.rate as number)
      : null;
  const unclear = delta === null || overlaps(now, last);
  const pts = delta === null ? 0 : Math.round(delta * 100);
  return {
    label,
    value: has
      ? now.n < MIN_N
        ? `${now.pass} of ${now.n}`
        : `${pct(now.rate as number)}%`
      : "—",
    change:
      delta === null
        ? null
        : `${pts === 0 ? "0" : pts > 0 ? `+${pts}` : `−${Math.abs(pts)}`} pts vs last week (${pct(last.rate as number)}%)`,
    tone: unclear || pts === 0 ? "flat" : pts > 0 ? "good" : "bad",
    sub: `${now.pass} of ${now.n}${now.low !== null && now.n >= MIN_N ? ` · ${pct(now.low)}–${pct(now.high as number)}%` : ""} · last week n ${last.n}`,
    unclear: delta !== null && overlaps(now, last),
  };
}

/** The three KPI cards of the Overview: success, rating, cost per success, this week against last. */
export function kpis(cards: EvalScorecard[], nowMs: number): Kpi[] {
  const week = weekStart(nowMs);
  const before = shift(week, -7);
  const cost = costWeek(cards, week);
  const lastCost = costWeek(cards, before);
  const delta = cost !== null && lastCost !== null ? cost - lastCost : null;
  return [
    rateKpi(
      "Success, this week",
      sumWeek(cards, "success", week),
      sumWeek(cards, "success", before),
    ),
    rateKpi(
      "Rating, this week",
      sumWeek(cards, "rating", week),
      sumWeek(cards, "rating", before),
    ),
    {
      label: "Cost per success, this week",
      value: cost === null ? "—" : `$${cost.toFixed(2)}`,
      change:
        delta === null || lastCost === null
          ? null
          : `${delta < 0 ? "−" : "+"}$${Math.abs(delta).toFixed(2)} vs last week ($${lastCost.toFixed(2)})`,
      tone:
        delta === null || Math.abs(delta) < 0.005
          ? "flat"
          : delta < 0
            ? "good"
            : "bad",
      sub: "lower is better",
      unclear: false,
    },
  ];
}

export type Weak = { target: string; dim: RateDim; rate: EvalRate };

/** The 4 lowest dimensions by the top of their interval, with n of 10 or more. */
export function weakest(cards: EvalScorecard[]): Weak[] {
  return cards
    .flatMap((c) =>
      RATE_DIMS.flatMap((dim) => {
        const rate = c.total[dim];
        return rate && rate.n >= 10 && rate.high !== null
          ? [{ target: c.target, dim, rate }]
          : [];
      }),
    )
    .sort((a, b) => (a.rate.high as number) - (b.rate.high as number))
    .slice(0, 4);
}

export type Dot = {
  target: string;
  cost: number;
  rate: number;
  frontier: boolean;
};

/** One point per agent with n ≥ 5: cost per success against success. The frontier is the non-dominated ones. */
export function paretoPoints(cards: EvalScorecard[]): Dot[] {
  const dots = cards.flatMap((c) => {
    const s = c.total.success;
    const cost = c.total.efficiency?.costPerSuccessUsd;
    return !isTeam(c.target) &&
      s &&
      s.n >= MIN_N &&
      s.rate !== null &&
      cost != null
      ? [{ target: c.target, cost, rate: s.rate, frontier: false }]
      : [];
  });
  let best = -1;
  for (const d of [...dots].sort(
    (a, b) => a.cost - b.cost || b.rate - a.rate,
  )) {
    if (d.rate > best) {
      d.frontier = true;
      best = d.rate;
    }
  }
  return dots;
}

/** Round numbers along the cost axis: 0 and every 1, 2 or 5 × 10^k up to `max`, at most six of them. */
export function costTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const raw = max / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let i = 0; i * step <= max + step * 1e-9; i++) {
    out.push(Number((i * step).toFixed(10)));
  }
  return out;
}

export type LabelBox = { x: number; y: number; text: string };
export type PlacedLabel = {
  x: number;
  y: number;
  anchor: "start" | "end" | "middle";
};

const CHAR_W = 6.8;
const LABEL_H = 13;
const DOT_R = 6;

/**
 * Where each point's label goes so no label sits on a point or on another label:
 * right of the point first, then left, above, below and the four diagonals. A label
 * that fits nowhere keeps the first place.
 */
export function placeLabels(
  boxes: LabelBox[],
  bounds: { left: number; right: number; top: number; bottom: number },
): PlacedLabel[] {
  type Rect = { l: number; r: number; t: number; b: number };
  const hit = (a: Rect, b: Rect) =>
    a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const dots: Rect[] = boxes.map((p) => ({
    l: p.x - DOT_R,
    r: p.x + DOT_R,
    t: p.y - DOT_R,
    b: p.y + DOT_R,
  }));
  const taken: Rect[] = [];
  return boxes.map((p, i) => {
    const w = p.text.length * CHAR_W;
    const options: { dx: number; dy: number; anchor: PlacedLabel["anchor"] }[] =
      [
        { dx: 9, dy: 0, anchor: "start" },
        { dx: -9, dy: 0, anchor: "end" },
        { dx: 0, dy: -12, anchor: "middle" },
        { dx: 0, dy: 16, anchor: "middle" },
        { dx: 9, dy: -11, anchor: "start" },
        { dx: 9, dy: 13, anchor: "start" },
        { dx: -9, dy: -11, anchor: "end" },
        { dx: -9, dy: 13, anchor: "end" },
      ];
    const rectOf = (o: (typeof options)[number]): Rect => {
      const x = p.x + o.dx;
      const l =
        o.anchor === "start" ? x : o.anchor === "end" ? x - w : x - w / 2;
      const cy = p.y + o.dy;
      return { l, r: l + w, t: cy - LABEL_H / 2, b: cy + LABEL_H / 2 };
    };
    const free = (r: Rect) =>
      r.l >= bounds.left &&
      r.r <= bounds.right &&
      r.t >= bounds.top &&
      r.b <= bounds.bottom &&
      dots.every((d, j) => j === i || !hit(r, d)) &&
      taken.every((t) => !hit(r, t));
    const chosen =
      options.find((o) => free(rectOf(o))) ??
      options.find((o) =>
        dots.every((d, j) => j === i || !hit(rectOf(o), d)),
      ) ??
      (options[0] as (typeof options)[number]);
    taken.push(rectOf(chosen));
    return { x: p.x + chosen.dx, y: p.y + chosen.dy, anchor: chosen.anchor };
  });
}

/**
 * Which version markers print their sha: scanning left to right, one whenever it
 * is at least `gap` px past the last printed one. The others keep their dashed line
 * (and their line in the list under the chart).
 */
export function labelledMarks(xs: number[], gap: number): boolean[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const shown = new Array<boolean>(xs.length).fill(false);
  let last = Number.NEGATIVE_INFINITY;
  for (const { x, i } of order) {
    if (x - last >= gap) {
      shown[i] = true;
      last = x;
    }
  }
  return shown;
}

/** The whole system's weeks for one dimension, summed over the agents shown. */
export function systemWeeks(cards: EvalScorecard[]): EvalWeek[] {
  const names = [
    ...new Set(
      cards.flatMap((c) =>
        isTeam(c.target) ? [] : c.weeks.map((w) => w.week),
      ),
    ),
  ].sort();
  return names.map((week) => {
    const r = sumWeek(cards, "success", week);
    return {
      week,
      tasks: r.n,
      canceled: 0,
      success: { ...r, failed: r.n - r.pass },
    };
  });
}

/** Targets whose profile does not load, from the errors (`agents/<id>/agent.md`). */
export function missing(
  errors: EvalProblem[],
): { target: string; name: string; path: string }[] {
  return errors.flatMap((e) => {
    const m = /(?:^|\/)(agents|teams)\/([^/]+)\/(?:agent|team)\.md$/.exec(
      e.file,
    );
    return m
      ? [
          {
            target: m[1] === "teams" ? `team:${m[2]}` : (m[2] as string),
            name: /no profile "([^"]+)"/.exec(e.problem)?.[1] ?? "unknown",
            path: repoRelative(e.file),
          },
        ]
      : [];
  });
}

export { DIM_LABEL };
