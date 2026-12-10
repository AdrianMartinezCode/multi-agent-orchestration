---
name: architecture-guardrails
description: How to add or use an architecture check (import and layer rules, cycles) with a baseline that tolerates today's violations and fails only on new ones, so a structured or tangled repo can only get better. Load it before adding a boundary rule or when a repo already has one (tier T2 and T3 only).
---
# Architecture guardrails

Why: rules written in prose erode under agents (in SlopCodeBench, structural erosion rose in 77% of agent runs, and quality prompts did not slow it), while checks that run hold. Several tools record existing violations in a committed baseline and fail only on new ones, so a messy repo can adopt a rule without fixing everything first. Research in `docs/research/adaptive-architecture/` of the agents' repo (ADR 0127).

## 1. When

- **T0 and T1: never add one.** Small projects do not need boundary tooling; it is structure for its own sake.
- **T2**: use the checks the repo has. Add a rule only when the spec names a boundary to protect (approved), and only with a tool the repo's stack already fits.
- **T3**: a baseline check is a good first step of a restructuring roadmap: it stops new tangles while the old ones are cleaned.

Never add a new dev dependency without the spec saying so.

## 2. Tools with a baseline

Flags change between versions: check them against the installed tool's `--help` or docs before relying on them.

| Stack | Tool | Baseline |
|---|---|---|
| JS/TS | dependency-cruiser | a baseline run (`--output-type baseline`, or `--baseline` in recent versions) writes `.dependency-cruiser-known-violations.json`; check with `--ignore-known`; `--baseline-mode shrink-only` lets it only shrink |
| JS/TS | ESLint (any error-level rule, e.g. `eslint-plugin-boundaries`, `import/no-cycle`) | `eslint --suppress-rule <rule>` or `--suppress-all` writes `eslint-suppressions.json`; a fixed violation must be pruned with `--prune-suppressions` |
| Java/Kotlin | ArchUnit | `FreezingArchRule.freeze(rule)` stores existing violations; set `freeze.store.default.allowStoreUpdate=false` in CI |
| Python | import-linter | contracts in `.importlinter`; existing violations listed under `ignore_imports` (check the installed version's docs) |
| Nx monorepo | `@nx/enforce-module-boundaries` | tag `depConstraints`; no baseline, so start with tags that already hold |

madge (`madge --circular`) finds cycles but has no baseline: use it to look, not as a gate.

## 3. Writing a rule

- One rule per boundary the repo's docs or spec name ("ui does not import db", "no cycles between modules"). Do not invent layers to check.
- Put a fix hint in the rule's message or comment ("move the query into `repo/`, call it from the service"): agents and humans fix what the error tells them to.
- Record the baseline in the same commit as the rule, then the check passes on the current code. Never grow the baseline to make a new change pass.
- Add the check to the commands `repo_commands` finds (a `package.json` script, `make` target or CI step) so later agents run it.

## 4. Using one

Run the repo's boundary check with the other checks. A new violation is blocking. A change that removes violations should shrink the baseline in the same commit (prune or regenerate in shrink-only mode).
