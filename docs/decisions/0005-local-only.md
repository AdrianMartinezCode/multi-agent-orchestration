# 0005. Local only on 127.0.0.1, startup token in iteration 2

- Status: accepted
- Date: 2026-12-01

## Context

The system is personal and runs on one machine. Remote access is not needed. But localhost is not automatically safe: any web page in the browser can try to call `http://127.0.0.1`, and this API can run shell commands through agents.

## Decision

- The server listens on `127.0.0.1` only. No login screen; remote access is out of scope.
- From iteration 2 (when the HTTP server appears): a random token is generated at startup and printed; the UI sends it on every request and live connection.
- Requests with a `Host` other than `localhost`/`127.0.0.1` or an `Origin` other than the UI's own are rejected. No permissive CORS headers.
- Iteration 1 is CLI-only and opens no port.

## Consequences

- Minimal setup, no auth system.
- Protects against cross-site requests and DNS rebinding.
- Remote access later needs a new ADR (private network or login).
