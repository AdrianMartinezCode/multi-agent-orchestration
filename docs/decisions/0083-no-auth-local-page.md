# 0083. `serve --no-auth`: the page without a token, from this machine

- Status: accepted
- Date: 2026-12-08

## Context

The page and the API need the startup token ([0018](0018-hono-server-token-cookie.md)): a new one every start, printed by `serve` and traded for a cookie. When the server runs as a background service (a systemd user unit started by a Claude Code `SessionStart` hook), nobody sees the printed URL, every restart (including `Restart=always` after a crash) makes the cookie and any bookmark stale, and the browser is often on the Windows side of WSL. Reaching the page means digging the new token out of the journal or `--url-file` each time. For one person on one machine that cost buys little today.

## Decision

- **`pnpm cli serve --no-auth`** drops the token for requests from this machine. The printed (and `--url-file`) URL is `http://127.0.0.1:<port>/`, the same across restarts. Without the flag nothing changes.
- **What still holds** ([0005](0005-local-only.md)): the server listens on `127.0.0.1` only; `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding); a foreign `Origin` gets 403; no CORS headers.
- **Reads pass; writes need the page's own `Origin`.** `GET`/`HEAD` need nothing. A `POST`/`DELETE` passes when it carries `Origin: http://127.0.0.1:<port>` or `localhost:<port>`, which browsers send from the page; a write with no `Origin` still needs the token. This keeps other sites' forms out and makes a plain `curl` write fail, though any local process can set the header.
- **Unchanged**: per-turn tokens for `/gate` and `/mcp`, external callers' tokens for `/mcp/external` and `/external/stream`, webhook secrets for `/hooks/`.
- `serve` prints a warning line when the flag is on.

## Consequences

- The page opens from a fixed URL, also from a Windows browser through WSL's localhost forwarding.
- Any process on the machine can read everything the API shows, and one that sets `Origin` can post as the human, approve a pending action or answer a question. That includes Claude agents whose allowed Bash commands can reach the port: with `--no-auth`, do not give agents `curl` or similar. Without the flag the token still guards this.
- Turning the token back on is removing the flag; a later need (several users, remote access) gets its own ADR.
