import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** The single-file page (ADR 0019), read once at startup. */
export const PAGE_HTML = readFileSync(
  new URL("./page.html", import.meta.url),
  "utf8",
);

const sha256 = (s: string) =>
  `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
const inline = (tag: string) =>
  [...PAGE_HTML.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(
    (m) => sha256(m[1] ?? ""),
  );

/**
 * Only the page's own inline script and style may run, and it may only talk to this
 * server. Agent output is untrusted text; this is the second line after `textContent`.
 */
export const PAGE_CSP = [
  "default-src 'none'",
  `script-src ${inline("script").join(" ")}`,
  `style-src ${inline("style").join(" ")}`,
  "connect-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
