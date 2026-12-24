import { mean } from "./stats.ts";

export type Reply = { status: number; body: Record<string, unknown> };

/** Route one request. `body` is the parsed JSON body, if any. */
export function handle(method: string, path: string, body?: unknown): Reply {
  if (method === "POST" && path === "/stats/mean") {
    const numbers = (body as { numbers?: unknown } | undefined)?.numbers;
    if (
      !Array.isArray(numbers) ||
      !numbers.every((n) => typeof n === "number")
    ) {
      return {
        status: 400,
        body: { error: "numbers must be an array of numbers" },
      };
    }
    return { status: 200, body: { mean: mean(numbers) } };
  }
  return { status: 404, body: { error: "not found" } };
}
