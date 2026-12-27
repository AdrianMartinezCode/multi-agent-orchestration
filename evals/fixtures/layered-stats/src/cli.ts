import { sum } from "./stats.ts";

export function run(argv: string[]): string {
  return String(sum(argv.map(Number)));
}
