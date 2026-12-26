// Shared formatters for time, money and paths (one place, ADR 0111).

/** A time as an ISO string, milliseconds or a Date. */
export type Moment = string | number | Date;

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** The one time format of the page: local 24-hour `13:14:38`, whatever the browser's locale. */
export function clock(at: Moment): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** A time on another day: `Dec 8, 18:40`. */
export function stamp(at: Moment): string {
  const d = new Date(at);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const sameDay = (a: Moment, b: Moment): boolean =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** `clock` for a time today, `stamp` for any other day. */
export const when = (at: Moment, now: Moment = Date.now()): string =>
  sameDay(at, now) ? clock(at) : stamp(at);

/** "just now", "5 min ago", "3 h ago", or the date. */
export function ago(iso: string, now: number | Date = Date.now()): string {
  const at = typeof now === "number" ? now : now.getTime();
  const s = Math.max(0, (at - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** A compact age for list rows: `40s`, `5m`, `3h`, `2d`. */
export function elapsed(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** A duration: `8s`, `1m 12s`, `2m`, `1h 2m`. */
export function lapse(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 === 0 ? `${m}m` : `${m}m ${s % 60}s`;
  return m % 60 === 0
    ? `${Math.floor(m / 60)}h`
    : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const money = (usd: number) => `$${usd.toFixed(2)}`;

/** The words of whatever was thrown. */
export const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** `/home/me/dev/repo/ws` → `…/repo/ws`; short paths stay as they are. */
export function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join("/")}`;
}

/** Every absolute path of three or more parts in `text`, shortened. */
export const shortenPaths = (text: string): string =>
  text.replace(/\/[\w.@~-]+(?:\/[\w.@~-]+){2,}/g, (p) => shortPath(p));
