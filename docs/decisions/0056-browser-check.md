# 0056. Checking the page in a headless browser

- Status: accepted
- Date: 2026-12-02

## Context

Page changes were checked only with component tests (jsdom) and API calls, with the look left to the human at the end of an iteration. That missed a real bug: iteration 8's live metrics and questions never appeared in a browser, because the page subscribes to Server-Sent Events by name and the new event types were not in its list; the tests fed events to the reducer directly. The human asked for a way for Claude to run the project, see the page and act on it.

## Decision

- **The Playwright MCP server** (`@playwright/mcp`, a pinned dev dependency) is a project MCP server named `browser` in `.mcp.json`. Claude Code offers it on start, and the human approves it once. It gives tools to navigate, click, type, wait for text, read an accessibility snapshot and take screenshots, which Claude then looks at.
- **Locked down:** headless, an in-memory profile (`--isolated`), and `--allowed-origins` limited to the sandbox (`http://127.0.0.1:7799`, `http://localhost:7799`), so the browser cannot reach other sites. Snapshots go to `data/browser/` (ignored by git).
- **A sandbox server:** `pnpm sandbox` builds the page and runs `serve` on port 7799 with a fresh database in `data/sandbox/`. It passes the new `serve --url-file <path>` flag, which writes the page URL with its token to a file readable only by the user, so a tool can open it without reading terminal output.
- **The browser** is Playwright's Chromium in the user's cache, installed with `pnpm browser:install` (pinned to the Playwright version the MCP server uses).
- **Practice** (CLAUDE.md): after a page change, open it in the sandbox, act like the human would, and look at screenshots before calling it done.

## Consequences

- Claude can find bugs that only show in a browser, as it did with the event subscription bug, which was fixed together with a TypeScript check that every live event type is subscribed.
- Agents in the sandbox are the real ones: Claude turns cost money and use the same worktrees under `data/worktrees/`.
- The MCP tools appear only in a Claude Code session started after `.mcp.json` exists and the server is approved.
- The page's own unit tests stay; the browser check adds to them and is not run by `pnpm check`.
