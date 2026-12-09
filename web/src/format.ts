// Shared formatters for time, money and paths (one place, ADR 0111).

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hourCycle: "h23" });

/** "just now", "5 min ago", "3 h ago", or the date. */
export function ago(iso: string, now: number | Date = Date.now()): string {
  const at = typeof now === "number" ? now : now.getTime();
  const s = Math.max(0, (at - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

export const money = (usd: number) => `$${usd.toFixed(2)}`;

/** `/home/me/dev/repo/ws` → `…/repo/ws`; short paths stay as they are. */
export function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join("/")}`;
}

/** Every absolute path of three or more parts in `text`, shortened. */
export const shortenPaths = (text: string): string =>
  text.replace(/\/[\w.@~-]+(?:\/[\w.@~-]+){2,}/g, (p) => shortPath(p));
