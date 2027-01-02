import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Stock } from "./types.ts";

/** The stock in `file`; a file that does not exist yet is an empty stock. */
export function load(file: string): Stock {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Stock;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { items: {}, log: [] };
    }
    throw err;
  }
}

/** Writes beside the file and renames, so a crash leaves the old stock whole. */
export function save(file: string, stock: Stock): void {
  const next = `${file}.tmp`;
  writeFileSync(next, `${JSON.stringify(stock, null, 2)}\n`);
  renameSync(next, file);
}
