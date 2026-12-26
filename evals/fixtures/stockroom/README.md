# stockroom

Stock keeping for a small workshop, from the command line. No dependencies; needs Node 24.

```bash
node src/main.ts add BOLT-M4 "Bolts M4" --reorder 50 --location "shelf 3"
node src/main.ts receive BOLT-M4 200
node src/main.ts ship BOLT-M4 30
node src/main.ts move BOLT-M4 "shelf 7"
node src/main.ts list
node src/main.ts low
node src/main.ts shipped --from 2026-03-01 --to 2026-03-31
```

The stock is one JSON file, `stock.json` in the current folder, or the file named by `STOCK_FILE`.

## How it behaves

- A SKU is letters, digits and `-`. Case does not matter: it is stored in upper case.
- Each item has a name, a quantity, a reorder level and, optionally, a location. Only `move` changes a location once the item exists.
- Stock never goes below zero.
- To correct a delivery that was typed wrong, receive a negative quantity. The correction is logged like any receipt, so the log shows both lines.
- `low` lists the items at or below their reorder level. A reorder level of 0 means the item is not reordered.
- `shipped` totals what was shipped per SKU. `--from` and `--to` are days (UTC) and both are included; either may be left out.
- One person uses it at a time: there is no locking between two runs.

Tests: `npm test`.
