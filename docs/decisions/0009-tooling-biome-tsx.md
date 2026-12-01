# 0009. Tooling: Biome for lint and format, tsx to run TypeScript

- Status: accepted
- Date: 2026-12-01

## Context

Iteration 1 needs a linter, a formatter and a way to run TypeScript sources (the CLI) without a build step. ESLint + Prettier is the common pair but means two tools, several plugins and two configs. The project is small and has no special lint needs.

## Decision

- **Biome** (`biome check`) for both linting (recommended preset) and formatting (2-space indent, double quotes). One dev dependency, one `biome.json`. Markdown is excluded: Biome pads tables to aligned columns, which makes the docs harder to edit and diff.
- **tsx** runs `src/cli.ts` directly (`pnpm cli`). No compiled output in iteration 1; `tsc --noEmit` only typechecks.
- **Vitest** for tests (already planned), **TypeScript strict** with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- `pnpm check` = typecheck + lint + test; run before every commit.
- pnpm only runs dependency install scripts that are explicitly allowed in `pnpm-workspace.yaml` (`allowBuilds`). `esbuild` (used by tsx and Vitest) is allowed; `better-sqlite3` will be added in E1.

## Consequences

- Fast, single-tool lint and format; fewer config files.
- Biome has fewer rules and plugins than ESLint; if a needed rule is missing, revisit with a new ADR.
- No build output means the CLI needs `tsx` at runtime; acceptable for a local tool. A build step can be added when something needs to ship.
