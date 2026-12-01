import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context, Hono } from "hono";

/** Where `pnpm build:web` writes the page (ADR 0041). */
export const DEFAULT_WEB_DIR = fileURLToPath(
  new URL("../../dist/web", import.meta.url),
);

/**
 * Only same-origin scripts and styles, no inline code, no eval; the page may only
 * talk to this server. Agent output is untrusted text; React renders it as text.
 */
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Built asset names: hashed, flat, no path parts. */
const ASSET_NAME = /^[\w.-]+$/;

function secure(c: Context): void {
  c.header("content-security-policy", PAGE_CSP);
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
}

/**
 * `GET /` serves the built `index.html`; `GET /assets/:name` its hashed files.
 * Files are read on each request, so a rebuild needs no restart.
 */
export function webRoutes(app: Hono, dir: string = DEFAULT_WEB_DIR): void {
  app.get("/", (c) => {
    secure(c);
    const index = join(dir, "index.html");
    if (!existsSync(index)) {
      return c.text("The page is not built: run `pnpm build:web`.", 500);
    }
    return c.html(readFileSync(index, "utf8"));
  });

  app.get("/assets/:name", (c) => {
    const name = c.req.param("name");
    const file = join(dir, "assets", name);
    const type = TYPES[extname(name)];
    if (!ASSET_NAME.test(name) || !type || !existsSync(file)) {
      return c.text("not found", 404);
    }
    secure(c);
    c.header("content-type", type);
    c.header("cache-control", "public, max-age=31536000, immutable");
    return c.body(readFileSync(file));
  });
}
