import { mean } from "./stats.ts";

export function handle(numbers: number[]): { status: number; body: number } {
  return { status: 200, body: mean(numbers) };
}
