import { mean } from "./stats.ts";

export type Result = { code: number; out: string };

/** Run one command line (without the program name). */
export function run(argv: string[]): Result {
  const [cmd, ...rest] = argv;
  if (cmd === "mean") {
    const nums = rest.map(Number);
    if (nums.length === 0 || nums.some(Number.isNaN)) {
      return { code: 2, out: "usage: mean N [N...]" };
    }
    return { code: 0, out: String(mean(nums)) };
  }
  return { code: 2, out: "unknown command" };
}
