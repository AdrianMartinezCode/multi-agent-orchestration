import assert from "node:assert/strict";
import { test } from "node:test";
import { add, move, receive, ship } from "../src/inventory.ts";
import type { Stock } from "../src/types.ts";

const AT = new Date("2026-03-10T09:00:00Z");

function stocked(): Stock {
  const stock: Stock = { items: {}, log: [] };
  add(stock, { sku: "nut-m4", name: "Nuts M4", quantity: 0, reorderAt: 20 });
  receive(stock, "NUT-M4", 100, AT);
  return stock;
}

test("a SKU is stored in upper case", () => {
  assert.equal(stocked().items["NUT-M4"]?.name, "Nuts M4");
});

test("the same SKU cannot be added twice", () => {
  const item = { sku: "NUT-M4", name: "Again", quantity: 0, reorderAt: 0 };
  assert.throws(() => add(stocked(), item), /already exists/);
});

test("shipping takes from the stock and is logged", () => {
  const stock = stocked();
  assert.equal(ship(stock, "nut-m4", 30, AT).quantity, 70);
  assert.equal(stock.log.length, 2);
});

test("more than there is cannot be shipped", () => {
  const stock = stocked();
  assert.throws(() => ship(stock, "nut-m4", 101, AT), /not enough NUT-M4/);
  assert.equal(stock.items["NUT-M4"]?.quantity, 100);
});

test("a negative receipt corrects a delivery, not below zero", () => {
  const stock = stocked();
  assert.equal(receive(stock, "nut-m4", -10, AT).quantity, 90);
  assert.throws(() => receive(stock, "nut-m4", -91, AT), /below zero/);
});

test("an item can be moved", () => {
  assert.equal(move(stocked(), "nut-m4", "bin 2").location, "bin 2");
});
