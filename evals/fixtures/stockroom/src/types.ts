export type Item = {
  sku: string;
  name: string;
  quantity: number;
  reorderAt: number;
  location?: string;
};

export type Entry = {
  at: string;
  sku: string;
  kind: "receive" | "ship";
  quantity: number;
};

export type Stock = {
  items: Record<string, Item>;
  log: Entry[];
};

/** A request the stock cannot carry out; the message is shown to the user. */
export class InventoryError extends Error {}
