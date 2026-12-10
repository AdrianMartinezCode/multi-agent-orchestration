---
name: follow-conventions
description: How to find and follow a repo's existing conventions (written rules, tool configs, the nearest similar code) so a change looks like the code around it. Load it before specifying, building or reviewing a change in a repo that has a structure (tier T2, or T1 with clear patterns).
---
# Follow conventions

Why: agents follow written rules well, but repository overviews do not help them, and generated convention files slightly hurt (ETH Zurich study, 2026). What works is short, verifiable rules and copying the code that is already there. Research in `docs/research/adaptive-architecture/` of the agents' repo (ADR 0126).

## 1. Sources, strongest first

1. **Checks that run.** Linter, formatter, type checker, architecture or import rules (`biome.json`, `.eslintrc*`, `eslint.config.*`, `ruff.toml`, `pyproject.toml [tool.*]`, `.editorconfig`, `tsconfig.json` strictness, `.dependency-cruiser*`, `.importlinter`, ArchUnit tests). A rule a tool enforces is not optional. `repo_commands` lists the check commands.
2. **Written rules.** `CLAUDE.md`, `AGENTS.md` (the nearest one to the files you change wins), `CONTRIBUTING.md`, `ARCHITECTURE.md`, ADRs or decision records. Read the ones that touch your change.
3. **The nearest similar code.** Find the closest existing example of what you are adding (another endpoint, another command, another component, another test of the same unit) with `git grep` or Glob. Two or three examples that agree are a convention; one is a hint.
4. **History.** `git log -p --follow` on a similar file shows how changes like yours were made and tested here.

When sources disagree, the stronger one wins, and a written rule beats a pattern the code has drifted from. If the code mostly does one thing and a rule says another, follow the rule and mention the drift.

## 2. What to copy

From the nearest similar code: where the file goes and its name; how modules export and import; naming of functions, types, files and tests; error handling (exceptions, result types, error codes) and logging; how configuration and dependencies are reached; the test file's place, framework, fixtures and assertion style; comment and docstring density.

Do not bring a pattern the repo does not use (a new state library, a DI container, a different test runner, a new folder kind) unless the task asks for it. A second way of doing something already done one way is a cost every reader pays.

## 3. Saying what you followed

In a spec or a build result, add one line: "Follows `path/to/example.ts` (the closest existing X)". A reviewer compares against it.

## 4. What to remember

Use `mcp__agentbus__remember` with scope `project` only for a convention that is not written down, cost you a mistake, and will matter again (for example "tests for routes go in `test/routes/`, not next to the file"). One verifiable line, not a tour of the repo. Never write convention files into the target repo yourself; propose an `AGENTS.md` line in your result if a rule should be written down.

## 5. Reviewing

A change that breaks a written or tool-enforced rule is a finding. A change that ignores the nearest similar code without a reason is a finding when it makes the code inconsistent (a second error style, a file in the wrong place). A preference that no rule or pattern supports is not a finding.
