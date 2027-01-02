# Contributing

Issues and pull requests are welcome. MAORCH is a small, opinionated project, so for anything larger than a fix, open an issue first to talk about the approach.

## Setup

```sh
pnpm install
pnpm check          # typecheck (server and web/), lint, page build, tests
```

`pnpm check` needs no model or API key. Run it before every commit. `pnpm format` applies Biome formatting and safe lint fixes.

Only one full test suite runs on a machine at a time: a second `pnpm test` or `pnpm check` waits and says who holds the lock. A run that names test files does not wait. For a change to docs only (root `*.md`, `docs/`, `web/index.html`, or the name, description or repository in `package.json`), `pnpm check:docs` is enough ([ADR 0211](../docs/decisions/0211-one-full-suite-and-a-docs-check.md)).

## How changes are made

1. **Read the docs first.** Start with [docs/architecture.md](../docs/architecture.md), then the ADRs in [docs/decisions/](../docs/decisions/README.md) for the area you are changing.
2. **Keep it simple.** Build only what is needed now. Items on the architecture's deferred list stay deferred until a real need appears.
3. **Small commits.** One logical change per commit, with a [Conventional Commits](https://www.conventionalcommits.org) style message (`feat(gate): …`, `fix(web): …`, `docs: …`).
4. **Every design choice gets an ADR.** Add `docs/decisions/NNNN-short-title.md` from the template in [docs/decisions/README.md](../docs/decisions/README.md) and a line in its index. To change a past decision, write a new ADR that supersedes it instead of rewriting the old one.
5. **Tests.** Add or update Vitest tests in `test/`. Tests use `FakeModel` and scripted stand-ins, never real model calls.
6. **Page changes.** Check them in a real browser against `pnpm sandbox:demo`, not only with unit tests ([guide](../docs/guides/web-page.md#checking-the-page-in-a-browser)).

## Adding an agent

Follow [docs/guides/adding-an-agent.md](../docs/guides/adding-an-agent.md). `test/agents-folder.test.ts` checks every folder in `agentbus/agents/`.

## Working with Claude Code

[CLAUDE.md](../CLAUDE.md) holds the same rules for Claude Code sessions in this repo, and `.claude/skills/` has project skills such as `add-agent`.
