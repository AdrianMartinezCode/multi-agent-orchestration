# 0019. Web page: one HTML file, no build, strict CSP

- Status: superseded by [0041](0041-react-page-vite.md)
- Date: 2026-12-01

## Context

Iteration 2's test is "send from the browser and watch turns stream live". The page needs agent cards, a transcript and a post box. Agent output is untrusted text (models can be steered by what they read), and the same server can run tools.

## Decision

- **One file, `src/server/page.html`**, with inline CSS and plain JavaScript. No framework, no bundler, no external requests. The server reads it once at startup and serves it at `GET /` behind the same access checks as the API (ADR 0018).
- **Data flow:** load `GET /api/agents` and `GET /api/log?limit=1000`, then follow `GET /api/events`. Live events append rows the same shape as log rows; a reconnect reloads history (ADR 0017). Agent cards are refreshed from `/api/agents` shortly after events, for queued counts.
- **Untrusted text only through `textContent`.** The script never uses `innerHTML` or similar; a test checks for it.
- **Content-Security-Policy:** `default-src 'none'`, `script-src` and `style-src` limited to the SHA-256 hashes of the page's own inline blocks (computed at startup, so editing the page needs no CSP change), `connect-src 'self'`, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`. Also `nosniff` and `no-referrer`.
- **Plain text, not markdown:** bodies keep line breaks (`white-space: pre-wrap`); rendering markdown waits for a real need.
- Biome lints the inline script like any other source.

## Consequences

- Nothing to build or install for the UI; the whole page is one reviewable file.
- Even if text were inserted as HTML by mistake, the CSP blocks injected scripts and outbound requests.
- The file will grow; when it passes a few hundred lines of script, or needs components, move to a small build (a new ADR).
