import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Ids } from "../../ports/ids.ts";

export const TOKEN_COOKIE = "token";

/** The bearer token of a request, if any. */
export function bearer(c: Context): string | undefined {
  return c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
}

/**
 * Local-only access (ADR 0005, ADR 0018), checked in this order:
 * 1. `Host` must be 127.0.0.1:<port> or localhost:<port> (DNS rebinding) → 403.
 * 2. `Origin`, when sent, must be the page's own → 403.
 * 3. Paths in `turnPaths`, and paths under a `ownAuthPrefixes` entry, stop
 *    here: they check their own credential (per-turn token, ADR 0021;
 *    webhook secret, ADR 0038).
 * 4. `GET /?token=<t>` with the right token sets an HttpOnly cookie and redirects to `/`.
 * 5. Every other request needs `Authorization: Bearer <t>` or the cookie → 401.
 *    With `noAuth` (ADR 0083) it does not: a read passes, and a write passes
 *    when it carries the page's own `Origin` (a browser on the page); a write
 *    without one still needs the token.
 * No CORS headers are ever sent.
 */
export function localAccess(opts: {
  token: string;
  ids: Pick<Ids, "sameToken">;
  port: number;
  turnPaths?: readonly string[];
  ownAuthPrefixes?: readonly string[];
  /** Local requests need no token for the page and the API (ADR 0083). */
  noAuth?: boolean;
}): MiddlewareHandler {
  const hosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);
  const turnPaths = new Set(opts.turnPaths ?? []);
  return async (c, next) => {
    const url = new URL(c.req.url);
    // The Node adapter builds the URL from the Host header.
    if (!hosts.has(url.host)) return c.json({ error: "forbidden host" }, 403);
    const origin = c.req.header("origin");
    if (origin !== undefined && !hosts.has(origin.replace(/^http:\/\//, ""))) {
      return c.json({ error: "forbidden origin" }, 403);
    }
    if (
      turnPaths.has(url.pathname) ||
      opts.ownAuthPrefixes?.some((p) => url.pathname.startsWith(p))
    ) {
      return next();
    }

    if (opts.noAuth) {
      const read = c.req.method === "GET" || c.req.method === "HEAD";
      if (read || origin !== undefined) return next();
    }

    const query = url.searchParams.get("token");
    if (c.req.method === "GET" && url.pathname === "/" && query !== null) {
      if (!opts.ids.sameToken(query, opts.token))
        return c.json({ error: "bad token" }, 401);
      setCookie(c, TOKEN_COOKIE, opts.token, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
      });
      return c.redirect("/", 303);
    }

    if (
      !opts.ids.sameToken(bearer(c) ?? getCookie(c, TOKEN_COOKIE), opts.token)
    ) {
      return c.json({ error: "missing or bad token" }, 401);
    }
    await next();
  };
}
