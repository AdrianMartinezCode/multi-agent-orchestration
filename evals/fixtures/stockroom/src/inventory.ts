import { InventoryError, type Item, type Stock } from "./types.ts";

const SKU = /^[A-Z0-9-]+$/;

export function find(stock: Stock, sku: string): Item {
  const item = stock.items[sku.toUpperCase()];
  if (!item) throw new InventoryError(`unknown SKU ${sku.toUpperCase()}`);
  return item;
}

export function add(stock: Stock, item: Item): Item {
  const sku = item.sku.toUpperCase();
  if (!SKU.test(sku)) throw new InventoryError(`bad SKU ${item.sku}`);
  if (stock.items[sku]) throw new InventoryError(`${sku} already exists`);
  if (item.name.trim() === "") throw new InventoryError("a name is needed");
  stock.items[sku] = { ...item, sku };
  return stock.items[sku];
}

function withQuantity(item: Item, quantity: number): Item {
  return {
    sku: item.sku,
    name: item.name,
    quantity,
    reorderAt: item.reorderAt,
  };
}

export function receive(
  stock: Stock,
  sku: string,
  quantity: number,
  at: Date,
): Item {
  const item = find(stock, sku);
  const total = item.quantity + quantity;
  if (quantity === 0) throw new InventoryError("nothing to receive");
  if (total < 0) {
    throw new InventoryError(`${item.sku} would go below zero`);
  }
  stock.items[item.sku] = withQuantity(item, total);
  stock.log.push({
    at: at.toISOString(),
    sku: item.sku,
    kind: "receive",
    quantity,
  });
  return stock.items[item.sku];
}

export function ship(
  stock: Stock,
  sku: string,
  quantity: number,
  at: Date,
): Item {
  const item = find(stock, sku);
  if (quantity <= 0) throw new InventoryError("ship at least one");
  if (quantity > item.quantity) {
    throw new InventoryError(`not enough ${item.sku}: ${quantity} in stock`);
  }
  stock.items[item.sku] = withQuantity(item, item.quantity - quantity);
  stock.log.push({
    at: at.toISOString(),
    sku: item.sku,
    kind: "ship",
    quantity,
  });
  return stock.items[item.sku];
}

export function move(stock: Stock, sku: string, location: string): Item {
  const item = find(stock, sku);
  if (location.trim() === "") throw new InventoryError("a location is needed");
  item.location = location;
  return item;
}
