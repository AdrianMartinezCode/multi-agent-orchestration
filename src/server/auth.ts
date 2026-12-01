import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

export const TOKEN_COOKIE = "token";

/** A fresh startup token: 32 random bytes, base64url. */
export const newToken = () => randomBytes(32).toString("base64url");

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time comparison; hashing first makes the lengths equal. */
export function sameToken(given: string | undefined, token: string): boolean {
  return given !== undefined && timingSafeEqual(digest(given), digest(token));
}

/**
 * Local-only access (ADR 0005, ADR 0018), checked in this order:
 * 1. `Host` must be 127.0.0.1:<port> or localhost:<port> (DNS rebinding) → 403.
 * 2. `Origin`, when sent, must be the page's own → 403.
 * 3. `GET /?token=<t>` with the right token sets an HttpOnly cookie and redirects to `/`.
 * 4. Every other request needs `Authorization: Bearer <t>` or the cookie → 401.
 * No CORS headers are ever sent.
 */
export function localAccess(opts: {
  token: string;
  port: number;
}): MiddlewareHandler {
  const hosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);
  return async (c, next) => {
    const url = new URL(c.req.url);
    // The Node adapter builds the URL from the Host header.
    if (!hosts.has(url.host)) return c.json({ error: "forbidden host" }, 403);
    const origin = c.req.header("origin");
    if (origin !== undefined && !hosts.has(origin.replace(/^http:\/\//, ""))) {
      return c.json({ error: "forbidden origin" }, 403);
    }

    const query = url.searchParams.get("token");
    if (c.req.method === "GET" && url.pathname === "/" && query !== null) {
      if (!sameToken(query, opts.token))
        return c.json({ error: "bad token" }, 401);
      setCookie(c, TOKEN_COOKIE, opts.token, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
      });
      return c.redirect("/", 303);
    }

    const bearer = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!sameToken(bearer ?? getCookie(c, TOKEN_COOKIE), opts.token)) {
      return c.json({ error: "missing or bad token" }, 401);
    }
    await next();
  };
}
