import type { Item, Stock } from "./types.ts";

const bySku = (a: { sku: string }, b: { sku: string }) =>
  a.sku.localeCompare(b.sku);

export function all(stock: Stock): Item[] {
  return Object.values(stock.items).sort(bySku);
}

export function low(stock: Stock): Item[] {
  return all(stock).filter(
    (item) => item.reorderAt > 0 && item.quantity <= item.reorderAt,
  );
}

export function shipped(
  stock: Stock,
  range: { from?: string; to?: string },
): { sku: string; quantity: number }[] {
  const totals = new Map<string, number>();
  for (const entry of stock.log) {
    if (entry.kind !== "ship") continue;
    if (range.from && entry.at < range.from) continue;
    if (range.to && entry.at > range.to) continue;
    totals.set(entry.sku, (totals.get(entry.sku) ?? 0) + entry.quantity);
  }
  return [...totals].map(([sku, quantity]) => ({ sku, quantity })).sort(bySku);
}
