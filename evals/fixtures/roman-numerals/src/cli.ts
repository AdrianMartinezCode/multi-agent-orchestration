import { fromRoman, toRoman } from "./roman.ts";

export type Result = { code: number; out: string };

const USAGE = "usage: to-roman N | from-roman NUMERAL";

/** Run one command line (without the program name). */
export function run(argv: string[]): Result {
  const [cmd, arg, ...extra] = argv;
  if (arg === undefined || extra.length > 0) return { code: 2, out: USAGE };
  try {
    if (cmd === "to-roman") {
      // Plain digits only: Number() would also take "", "0x10" and "1e3".
      if (!/^[1-9][0-9]*$/.test(arg)) return { code: 2, out: USAGE };
      return { code: 0, out: toRoman(Number(arg)) };
    }
    if (cmd === "from-roman") {
      return { code: 0, out: String(fromRoman(arg)) };
    }
  } catch (e) {
    if (e instanceof RangeError) return { code: 2, out: e.message };
    throw e;
  }
  return { code: 2, out: USAGE };
}
