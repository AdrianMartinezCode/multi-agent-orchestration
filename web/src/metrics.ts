import type { TurnMetrics } from "./wire.ts";

// Short numbers for turn metrics (ADR 0053): 12.3k, 1M, 120 MB, $0.15, 6.6 s.

const trim = (n: number) => String(Number(n.toFixed(1)));

export function tokens(n: number): string {
  if (n >= 1_000_000) return `${trim(n / 1_000_000)}M`;
  if (n >= 1000) return `${trim(n / 1000)}k`;
  return String(n);
}

export function bytes(n: number): string {
  if (n >= 1024 ** 3) return `${trim(n / 1024 ** 3)} GB`;
  return `${Math.round(n / 1024 ** 2)} MB`;
}

export function usd(n: number): string {
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function seconds(ms: number): string {
  const s = ms / 1000;
  return s >= 60
    ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
    : `${trim(s)} s`;
}

/** `19.8k / 1M ctx`, `19.8k ctx` without a window, or nothing without context. */
export function context(m: TurnMetrics): string | undefined {
  if (m.contextTokens === undefined) return undefined;
  const window = m.contextWindow ? ` / ${tokens(m.contextWindow)}` : "";
  return `${tokens(m.contextTokens)}${window} ctx`;
}

/** Share of the window in use, 0–1, when both are known. */
export function contextShare(m: TurnMetrics): number | undefined {
  if (m.contextTokens === undefined || !m.contextWindow) return undefined;
  return Math.min(1, m.contextTokens / m.contextWindow);
}

const allTokens = (m: TurnMetrics) =>
  m.inputTokens + m.cachedTokens + m.outputTokens;

/** A running turn: context, memory and CPU (what changes while it runs). */
export function liveLine(m: TurnMetrics): string {
  return [
    m.model,
    context(m) ?? `${tokens(allTokens(m))} tok`,
    m.rssBytes !== undefined && bytes(m.rssBytes),
    m.cpuSeconds !== undefined && `${trim(m.cpuSeconds)} s CPU`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A finished turn in one line: context, tokens, cost, time. */
export function summaryLine(m: TurnMetrics): string {
  return [
    m.model && `by ${m.model}`,
    context(m),
    `${tokens(allTokens(m))} tok`,
    m.costUsd !== undefined && usd(m.costUsd),
    seconds(m.durationMs),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Every field, labelled, for the opened turn. */
export function fullRows(m: TurnMetrics): [string, string][] {
  const rows: [string, string | false][] = [
    ["model", m.model ?? false],
    ["context", context(m) ?? false],
    ["input", tokens(m.inputTokens)],
    ["cached", tokens(m.cachedTokens)],
    ["output", tokens(m.outputTokens)],
    ["cost", m.costUsd !== undefined && usd(m.costUsd)],
    ["time", seconds(m.durationMs)],
    ["peak memory", m.peakRssBytes !== undefined && bytes(m.peakRssBytes)],
    ["CPU", m.cpuSeconds !== undefined && `${trim(m.cpuSeconds)} s`],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== false);
}
