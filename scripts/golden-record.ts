// Records the named golden test files (ADR 0141):
//   pnpm golden:record test/features/feedback-golden.test.ts [more files...]
// Nothing is recorded without a file name, so one run never rewrites every
// golden by accident.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE =
  "usage: pnpm golden:record <golden test file>... (e.g. test/features/feedback-golden.test.ts); it records only the files named";

/** The golden test files in `args`; throws the usage or the first bad name. */
export function goldenFiles(args: string[]): string[] {
  if (args.length === 0) throw new Error(USAGE);
  for (const arg of args) {
    if (!existsSync(arg) || !/golden.*\.test\.ts$/.test(basename(arg))) {
      throw new Error(`${arg} is not a golden test file`);
    }
  }
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let files: string[];
  try {
    files = goldenFiles(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
  const run = spawnSync("pnpm", ["exec", "vitest", "run", ...files], {
    stdio: "inherit",
    env: { ...process.env, GOLDEN_RECORD: "1" },
  });
  process.exit(run.status ?? 1);
}
