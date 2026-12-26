import { fromRoman, toRoman } from "./roman.ts";

export type Reply = { status: number; body: Record<string, unknown> };

const bad = (error: string): Reply => ({ status: 400, body: { error } });

/** Route one request. `body` is the parsed JSON body, if any. */
export function handle(method: string, path: string, body?: unknown): Reply {
  const fields = (body ?? {}) as { number?: unknown; roman?: unknown };
  try {
    if (method === "POST" && path === "/roman") {
      if (typeof fields.number !== "number") return bad("number is required");
      return { status: 200, body: { roman: toRoman(fields.number) } };
    }
    if (method === "POST" && path === "/number") {
      if (typeof fields.roman !== "string") return bad("roman is required");
      return { status: 200, body: { number: fromRoman(fields.roman) } };
    }
  } catch (e) {
    if (e instanceof RangeError) return bad(e.message);
    throw e;
  }
  return { status: 404, body: { error: "not found" } };
}
