export type Item = { price: number; qty: number };

/** What the items cost together. */
export function total(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price, 0);
}
