// What a failed model call means for the chain (ADR 0062): try the next
// candidate (with or without a cooldown for this one), or stop.

export type ErrorClass =
  | "rate_limited"
  | "out_of_credits"
  | "auth"
  | "model_not_found"
  | "context_too_large"
  | "upstream"
  | "bad_request"
  | "aborted";

export type Classified = {
  cls: ErrorClass;
  /** `stop`: the request itself is wrong (or cancelled); no other model will do better. */
  action: "next" | "stop";
  /** `backoff`: the health tracker's growing cooldown; a number: this many ms. */
  cooldown: "backoff" | number | null;
  status?: number;
  message: string;
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const CONTEXT_WORDS = /context|token|too long|too large|maximum length/i;

/** The HTTP status of an OpenAI client error, or of anything shaped like one. */
function statusOf(err: unknown): number | undefined {
  const s = (err as { status?: unknown })?.status;
  return typeof s === "number" ? s : undefined;
}

function headerOf(err: unknown, name: string): string | undefined {
  const h = (err as { headers?: unknown })?.headers;
  if (!h) return undefined;
  if (typeof (h as Headers).get === "function") {
    return (h as Headers).get(name) ?? undefined;
  }
  const value = (h as Record<string, unknown>)[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Milliseconds to wait, from `Retry-After` (seconds or an HTTP date) or
 * `retry-after-ms`; capped at a day. Undefined when absent or unreadable.
 */
export function retryAfterMs(
  err: unknown,
  now = Date.now(),
): number | undefined {
  const ms = headerOf(err, "retry-after-ms");
  if (ms && Number.isFinite(Number(ms))) {
    return Math.min(Math.max(0, Number(ms)), DAY);
  }
  const value = headerOf(err, "retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds))
    return Math.min(Math.max(0, seconds) * 1000, DAY);
  const at = Date.parse(value);
  if (Number.isNaN(at)) return undefined;
  return Math.min(Math.max(0, at - now), DAY);
}

const isAbort = (err: unknown): boolean =>
  (err as { name?: string })?.name === "AbortError" ||
  (err as { name?: string })?.name === "APIUserAbortError";

/** The table in ADR 0062. */
export function classify(err: unknown, now = Date.now()): Classified {
  const message = (err as Error)?.message ?? String(err);
  const status = statusOf(err);
  const base = { message: message.slice(0, 300), ...(status && { status }) };
  if (isAbort(err)) {
    return { ...base, cls: "aborted", action: "stop", cooldown: null };
  }
  switch (status) {
    case 429:
      return {
        ...base,
        cls: "rate_limited",
        action: "next",
        cooldown: retryAfterMs(err, now) ?? "backoff",
      };
    case 402:
      return { ...base, cls: "out_of_credits", action: "next", cooldown: HOUR };
    case 401:
    case 403:
      return { ...base, cls: "auth", action: "next", cooldown: HOUR };
    case 404:
      return {
        ...base,
        cls: "model_not_found",
        action: "next",
        cooldown: HOUR,
      };
    case 413:
      return {
        ...base,
        cls: "context_too_large",
        action: "next",
        cooldown: null,
      };
    case 400:
      return CONTEXT_WORDS.test(message)
        ? { ...base, cls: "context_too_large", action: "next", cooldown: null }
        : { ...base, cls: "bad_request", action: "stop", cooldown: null };
    case 422:
      return { ...base, cls: "bad_request", action: "stop", cooldown: null };
  }
  // 408, 5xx, timeouts, network errors, and anything without a status.
  return { ...base, cls: "upstream", action: "next", cooldown: "backoff" };
}
