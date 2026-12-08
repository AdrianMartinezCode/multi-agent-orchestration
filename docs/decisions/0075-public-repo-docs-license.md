# 0075. Public repository: MIT license, a landing README, and guides for reference

- Status: accepted
- Date: 2026-12-08

## Context

The repository is now public on GitHub, renamed to `multi-agent-orchestration`. It had no license, so nobody could legally reuse the code. The root README had grown into a 130-line reference manual, one section per iteration's feature, with no summary of what the project is or why it exists. A first-time reader had to read it all to learn whether the project was relevant to them. `docs/` had no index, and some features (tasks, outside orchestrators, the researcher) were documented only in ADRs and `plugin/README.md`.

## Decision

- License the code under **MIT**: `LICENSE` at the root and `"license": "MIT"` in `package.json`.
- The **root README is a landing page**: what the project is, why, a diagram of how a turn works, features with links, a quick start, a documentation map, the layout, status, security notes, and license. It stays short.
- The **reference moves into `docs/guides/`**, one guide per area: getting started, the web page, Claude Code agents, rules and approvals, tasks and outside sessions, webhooks and schedules, next to the existing adding-an-agent guide.
- **`docs/README.md`** indexes guides, architecture, decisions, plans and research.
- **`CONTRIBUTING.md`** states the working rules from `CLAUDE.md` for human contributors.

## Consequences

- A visitor learns what the project is from the first screen, and finds reference material by area instead of by iteration.
- A new feature needs its guide updated, not the root README, unless it changes the feature list or the quick start.
- Guides repeat some facts from ADRs. ADRs stay the record of why; guides say how to use what is built now, and are edited when it changes.
