import { table } from "./format.ts";
import { add, move, receive, ship } from "./inventory.ts";
import { all, low, shipped } from "./reports.ts";
import { load, save } from "./store.ts";
import { InventoryError, type Item } from "./types.ts";

export type Context = { file: string; now: () => Date };
export type Result = { code: number; out: string };

const USAGE =
  "usage: add SKU NAME [--reorder N] [--location L] | receive SKU N | ship SKU N | move SKU L | list | low | shipped [--from DAY] [--to DAY]";

/** How many positional arguments and which options each command takes. */
const COMMANDS: Record<string, { args: number; options: string[] }> = {
  add: { args: 2, options: ["reorder", "location"] },
  receive: { args: 2, options: [] },
  ship: { args: 2, options: [] },
  move: { args: 2, options: [] },
  list: { args: 0, options: [] },
  low: { args: 0, options: [] },
  shipped: { args: 0, options: ["from", "to"] },
};

function whole(text: string): number {
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new InventoryError(`not a whole number: ${text}`);
  }
  return Number(text);
}

function day(text: string | undefined): string | undefined {
  if (text !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new InventoryError(`not a day (YYYY-MM-DD): ${text}`);
  }
  return text;
}

const rows = (items: Item[]) =>
  table(
    items.map((i) => [i.sku, i.name, String(i.quantity), i.location ?? "-"]),
  );

/** Run one command line (without the program name). */
export function run(argv: string[], context: Context): Result {
  const [cmd = "", ...rest] = argv;
  const args: string[] = [];
  const options: Record<string, string> = {};
  const shape = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : undefined;
  if (!shape) return { code: 2, out: USAGE };
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i] as string;
    if (!word.startsWith("--")) {
      args.push(word);
      continue;
    }
    const value = rest[++i];
    const name = word.slice(2);
    if (!shape.options.includes(name) || value === undefined) {
      return { code: 2, out: USAGE };
    }
    options[name] = value;
  }
  if (args.length !== shape.args) return { code: 2, out: USAGE };

  const [sku = "", value = ""] = args;
  try {
    const stock = load(context.file);
    if (cmd === "list") return { code: 0, out: rows(all(stock)) };
    if (cmd === "low") return { code: 0, out: rows(low(stock)) };
    if (cmd === "shipped") {
      const totals = shipped(stock, {
        from: day(options.from),
        to: day(options.to),
      });
      return {
        code: 0,
        out: table(totals.map((t) => [t.sku, String(t.quantity)])),
      };
    }
    let item: Item;
    if (cmd === "add") {
      const reorderAt = whole(options.reorder ?? "0");
      if (reorderAt < 0) throw new InventoryError("reorder level is negative");
      item = add(stock, {
        sku,
        name: value,
        quantity: 0,
        reorderAt,
        ...(options.location && { location: options.location }),
      });
    } else if (cmd === "receive") {
      item = receive(stock, sku, whole(value), context.now());
    } else if (cmd === "ship") {
      item = ship(stock, sku, whole(value), context.now());
    } else {
      item = move(stock, sku, value);
    }
    save(context.file, stock);
    return { code: 0, out: rows([item]) };
  } catch (err) {
    if (err instanceof InventoryError) return { code: 1, out: err.message };
    throw err;
  }
}
