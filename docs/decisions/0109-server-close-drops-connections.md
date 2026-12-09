# 0109. Closing the server drops open connections; a restart never waits on it

- Status: accepted
- Date: 2026-12-09
- Changes: [0091](0091-ops-ships-and-updates-server.md) (how `serve` restarts)

## Context

On 2026-12-09 `serve` under systemd logged `restarting: update f04d8b3..0d1507e by ops`, then port 7777 refused connections while the same process stayed alive for over four minutes, until a manual `systemctl --user restart`.

The restart ([0091](0091-ops-ships-and-updates-server.md)) awaits `stack.close()`, which was `http.Server.close()` alone. That call stops listening at once (hence the refused connections) but its callback waits until every open connection ends. Node closes idle keep-alive sockets itself; it does not close connections with a response still in flight. The live streams never finish on their own: the page's `/api/events` (SSE with a heartbeat), `/external/stream` (the agentbus plugin monitor's `curl -N`) and the Tasks view's task streams. With a page or a monitor open, `close()` never resolves, so the process never reaches `respawn()` and `process.exit(0)`. A test with one open `/api/events` client reproduces it.

## Decision

- **`listenLocal`'s `close` drops every connection.** It calls `server.close()` and then `server.closeAllConnections()`, so live streams end and the close resolves. Clients reconnect: the page's `EventSource` does by itself and reloads history ([0017](0017-live-events.md)); the plugin monitor sees its stream end. A request still in flight is cut too; by the time a restart closes, running turns have ended or the drain timeout has passed, and a cut turn is replayed ([0014](0014-atomic-turn-commit.md)).
- **A restart never waits on closing.** `closeWithin(stack.close)` gives up after 10 s (`CLOSE_MS`) or on an error, logs `restart: the server … ; restarting anyway`, and the restart goes on: close the database (an error is logged, not thrown), release the lock, respawn, exit.

## Consequences

- With the page or a monitor open, a restart takes about as long as the running turns, not forever.
- Any future thing `stack.close()` waits on that hangs costs at most 10 s of a restart instead of the server.
- The page shows "reconnecting…" briefly during a restart, as it already did when the server stopped.
