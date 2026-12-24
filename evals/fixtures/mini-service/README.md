# mini-service

A tiny TypeScript package with three layers over one idea, for cases that need a change across several files. No dependencies; `pnpm test` runs `node --test`.

- `src/stats.ts`: the module (`sum`, `mean`).
- `src/handler.ts`: an HTTP-style route function, `handle(method, path, body)`, no real server. `POST /stats/mean` with `{ "numbers": [...] }`.
- `src/cli.ts`: a command function, `run(argv)`, returning `{ code, out }`. `mean 1 2 3` prints the mean.
- `test/stats.test.ts`, `test/handler.test.ts`, `test/cli.test.ts`: one test file per layer.
