---
name: incremental-restructure
description: How to bring order to messy or legacy code in small steps that keep the build green - characterization tests, one named refactoring per commit, expand/migrate/contract, branch by abstraction, strangler fig, hotspot first. Load it before refactoring, restructuring, or changing untested code (tier T3).
---
# Incremental restructuring

Why: agents solve about 22% of multi-file refactoring tasks against 87% for humans (RefactorBench), and the best agent did only 39% of compound refactorings, sometimes passing tests with empty methods (SWE-Refactor). Naming the refactoring, one atomic step at a time, frozen tests and a check that the refactoring really happened are what helps. The techniques are Fowler's and Feathers'. Research in `docs/research/adaptive-architecture/` of the agents' repo (ADR 0126).

## 1. Rules for every step

- **Safety net first.** Before changing code with no tests, write characterization tests: call the code, assert something you expect to be wrong, let the failure show the real output, then assert that. They pin down what it does now, bugs included. Find a seam (a place to substitute behaviour without editing there: a parameter, an import, an interface) if the code cannot be called in a test.
- **Two hats.** A refactoring commit changes structure and keeps behaviour; a behaviour commit changes behaviour. Never both in one commit.
- **Name it.** Every refactoring commit names one refactoring from the catalogue (Extract Function, Inline Function, Move Function, Rename, Extract Module, Introduce Parameter Object, Replace Conditional with Polymorphism, Split Phase, Encapsulate Variable ...) and the symbols: `refactor: Move parseConfig from cli.ts to config.ts`.
- **Green at every commit.** Build, type check and the existing tests pass after each step. If a step breaks them, revert it and take a smaller one.
- **Tests are frozen.** A refactoring must not edit, skip or delete a test, except to move or rename it alongside the code it tests (say so in the commit).
- **Prefer tools to hand edits.** Use a language server or IDE rename/move where one is available; otherwise keep each edit mechanical and small.
- **Keep a state file** for work across several steps or turns: `runs/<id>/RESTRUCTURE.md` with the goal, the steps done (commit ids), the next step, and what you learned. Re-read it before each step.

## 2. Choosing where

Clean where change happens, not where the code looks worst. Hotspots are files that change often and are large or complex: `git log --format= --name-only --since=12.months | sort | uniq -c | sort -rn | head -20`, then their size. A messy file nobody touches can stay messy.

In a feature task, do at most one small cleanup (minutes, not hours) in the code you are already changing, as its own commit before the feature ("make the change easy, then make the easy change"). Larger moves become roadmap steps.

## 3. Techniques for bigger moves

- **Preparatory refactoring.** Write the test for the new behaviour and mark it skipped; refactor until the change is easy; make the change; unskip.
- **Parallel change (expand, migrate, contract)** for a signature, interface, schema or API change: add the new form next to the old; move callers over, a few per commit; remove the old form when nothing uses it. Every phase is releasable.
- **Branch by abstraction** to replace a module or library used in many places: put an interface in front of it for one caller; move all callers to the interface; build the new implementation behind it; switch; delete the old one (and the interface if it has no other use).
- **Strangler fig** to replace a whole subsystem: build new parts beside the old, route behaviour to them piece by piece, keep both running until the old one has nothing left.
- **Mikado graph** when a goal has hidden prerequisites: try the change, note what breaks, revert, do the prerequisites first (leaves of the graph), repeat.

## 4. A roadmap

For a restructuring task, write the steps first: the goal structure in two or three sentences, then numbered steps, each one named refactoring or one phase of a technique above, each leaving the repo green, ordered so the hotspots come first. Ask for approval before the first step when the roadmap moves modules or changes public interfaces.

## 5. Checking a step (verifier, reviewer)

- The step's tests and build pass, and no test was edited, skipped or deleted (beyond moves named in the commit).
- The named refactoring is visible in the diff: the symbol moved, renamed or extracted, and no other logic lines changed.
- Bodies replaced by stubs, empty functions, removed branches or swallowed errors are blocking even when tests pass.
