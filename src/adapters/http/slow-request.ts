import type { MiddlewareHandler } from "hono";

/** Paths that wait on purpose: notice waits, and `watch_task` / `wait_seconds` over MCP. */
const WAITS = ["/external/notices", "/mcp/external"];

/**
 * Logs one line for a request the handler took over `thresholdMs` (default
 * 1000) to answer, so a slow route shows up in the log. Event streams and the
 * paths in `WAITS` are left out; the time is until the response is returned.
 */
export function slowRequests(opts: {
  warn?: (line: string) => void;
  thresholdMs?: number;
}): MiddlewareHandler {
  const warn = opts.warn ?? ((l) => process.stderr.write(`${l}\n`));
  const threshold = opts.thresholdMs ?? 1000;
  return async (c, next) => {
    const start = performance.now();
    await next();
    const ms = Math.round(performance.now() - start);
    if (ms < threshold || WAITS.includes(c.req.path)) return;
    const type = c.res.headers.get("content-type") ?? "";
    if (type.startsWith("text/event-stream")) return;
    const length = Number(c.res.headers.get("content-length") ?? Number.NaN);
    const size = Number.isFinite(length)
      ? length >= 1048576
        ? ` ${Math.round(length / 1048576)} MB`
        : ` ${Math.round(length / 1024)} KB`
      : "";
    warn(`slow request: ${c.req.method} ${c.req.path} ${ms} ms${size}`);
  };
}
