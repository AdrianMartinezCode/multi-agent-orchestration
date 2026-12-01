# 0041. The page is a React app built with Vite and served from `dist/web`

- Status: accepted (supersedes 0019)
- Date: 2026-12-01

## Context

ADR 0019 made the page one HTML file with inline script and style, no build, and a CSP pinned to the hashes of that inline code. After five iterations it is about 440 lines that render by hand with `textContent`, and adding a view means editing that one file. Iteration 6 adds several new views (conversation graph, agent details, database tab) and asked for the page as a React app ([plan](../plan/iteration-6/README.md), decision 1).

## Decision

- **The app lives in `web/`:** Vite, React and strict TypeScript, with its own `web/tsconfig.json` that extends the root one and adds the DOM libraries and JSX. Biome lints and formats it like the server code.
- **Wire types come from the server:** `web/src/wire.ts` re-exports the server's types (`LiveEvent`, `LogRow`, `Approval`, `Envelope`) as type-only imports, so the page and the API cannot drift apart. Only the `/api/agents` card shape is declared on the page side.
- **State is a pure reducer:** `web/src/model.ts` turns the log and live events into what the page shows, and `web/src/rows.ts` turns rows into views. Both are tested without a DOM. Components only render.
- **Build:** `pnpm build:web` writes `dist/web/` (git-ignored), with `index.html` and hashed files in `assets/`. Vite's inline module-preload polyfill is off, so the built HTML has no inline code. `pnpm check` runs the build, and `pnpm typecheck` checks `web/` too.
- **Serving:** the same Hono server and the same access checks (ADR 0005, 0018).
  - `GET /` serves `dist/web/index.html`, and `GET /assets/:name` serves the built files. Asset names must be flat, and only known file types are served. Assets are cached as immutable.
  - Files are read on each request, so a rebuild needs no restart.
  - Without a build, `/` answers 500 with "run `pnpm build:web`".
  - `createApp({ webDir })` points elsewhere for tests.
- **CSP:** `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. No inline code and no eval.
- **Still no HTML from strings:** React renders strings as text, and Biome's `noDangerouslySetInnerHtml` is an error.
- **Tests:** component tests run in Vitest with jsdom (`// @vitest-environment jsdom`) and Testing Library, with `fetch` and `EventSource` stubbed. No browser is needed.

## Consequences

- A new view is a new component, not an edit to one big file.
- Using the page now needs a build step (`pnpm build:web`). A fresh clone that only runs `serve` gets the 500 message until it builds.
- The CSP no longer needs inline hashes, and no inline code can run at all.
- New dependencies: `react` and `react-dom` at runtime; `vite`, `@vitejs/plugin-react`, `jsdom` and `@testing-library/react` for development.
