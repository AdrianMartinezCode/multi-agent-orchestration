// Records rules/inventory.json (ADR 0148): pnpm inventory:record, then
// pnpm format. It is a script because the gate allows no env prefix.
import { spawnSync } from "node:child_process";

const run = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "test/rules-inventory.test.ts"],
  { stdio: "inherit", env: { ...process.env, INVENTORY_RECORD: "1" } },
);
process.exit(run.status ?? 1);
