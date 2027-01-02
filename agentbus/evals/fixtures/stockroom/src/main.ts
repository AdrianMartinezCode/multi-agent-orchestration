#!/usr/bin/env node
import { run } from "./cli.ts";

const { code, out } = run(process.argv.slice(2), {
  file: process.env.STOCK_FILE ?? "stock.json",
  now: () => new Date(),
});
if (out) console.log(out);
process.exitCode = code;
