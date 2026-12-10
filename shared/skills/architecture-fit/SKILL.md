---
name: architecture-fit
description: How much structure a change may bring, by the project's tier (T0 small, T1 growing, T2 structured, T3 tangled) read from signals in the repo. Load it before planning, specifying, building or reviewing a code change in any repo.
---
# Architecture fit

Why these rules: `docs/research/adaptive-architecture/` in the agents' repo (ADR 0126). In short: no source gives a size at which layers, interfaces or dependency injection start to pay, so the tier comes from what the repo shows; models tend to add files, abstractions and flexibility nobody asked for, and prompts alone only slow that down; duplication is cheaper than the wrong abstraction.

## 1. Read the tier

Look, do not guess. `repo_outline` and `repo_commands` (your working directory as `path`), the root files, `git log --oneline | head`, and the area you will change. Pick the **lowest** tier whose signals fit, and say in your result which signals you saw.

| Tier | Signals |
|---|---|
| **T0 small** | A handful of files or one package; one author; few or no tests; no CI; no written structure (no ARCHITECTURE.md, ADRs or module docs) |
| **T1 growing** | Several features or entry points; tests exist; the same logic or smell shows up in more than one place; still no written structure |
| **T2 structured** | Written structure (CLAUDE.md/AGENTS.md rules, ARCHITECTURE.md, ADRs, module or layer folders used consistently), CI, linters; roughly 10k lines or more |
| **T3 tangled** | Big, but the code you must change has no tests, patterns are mixed, imports go in circles, a few files change in every commit and are long |

Size alone never moves the tier. A big repo with clean, consistent modules is T2; a small one with no tests where you change code is still T0, not T3. When a repo's signals move up (a second contributor, CI, the third copy of something), its tier moves up with them: that is how a small project gets conventions when it grows, and not before.

## 2. What each tier allows

**Every tier**
- Make the change asked for, and what it needs. No extra features, options, configuration or "while I was here" improvements.
- No new file, folder, layer, interface, base class, factory, wrapper, config setting or dependency unless the change cannot be done well without it. Write the one-line reason for each in your result (the reviewer checks it).
- No error handling, validation or fallbacks for cases that cannot happen; validate at real boundaries (user input, network, files).
- Do not edit tests to make them pass. Tests check the code; they do not define it.
- Delete scratch files you made.
- Two copies of the same logic that have already drifted apart (one was changed, the other not) are a bug at any tier, even where duplication is otherwise fine. Report it in your result. If your change must go into both copies, say so; merging them is a behaviour change when they disagree, so it is its own step, not a hidden part of yours.
- Refactoring and tests are not speculative work (YAGNI is about features you presume you will need, not about making code easier to change). A small preparatory refactoring that makes the asked change simpler is welcome; a refactoring nobody needed now is not.

**T0 small**
- Put code where it is used. A function in the same file beats a new module. Plain functions and data beat classes.
- Duplication is fine. Extract only on the third copy, and only if the three have the same shape and reason to change.
- No architecture: no layers, ports and adapters, DI, repositories, services, event buses or plugin systems.
- One test for the behaviour you changed, in the style of the tests that exist (or the language's default runner if none do).

**T1 growing**
- Group by feature (a folder or module per feature) rather than by technical kind, when you add a new feature.
- An interface only at a real seam: an external system (network, disk, clock, third-party API), a test boundary you need now, or a second implementation that exists now.
- An abstraction that fights its callers (flags, special cases per caller): inline it back into the callers, then extract what is really shared.
- Third copy with a clear shape: extract it, in the same change only if it is small; otherwise note it.

**T2 structured**
- Follow the repo: load `shared:follow-conventions`. The written rules and the nearest similar code decide where and how, not your preference.
- New module, layer or boundary: only with a written decision in that repo (ADR or the doc it uses), proposed in the spec, approved by the caller.
- Boundary checks with a baseline: load `shared:architecture-guardrails` if the repo has one or the spec asks for one.

**T3 tangled**
- Load `shared:incremental-restructure`. Characterization tests before changing untested code; one named refactoring per commit; behaviour changes in their own commit.
- Clean only where you work (the hotspot you touch), a few minutes' worth, unless the task is a restructuring step.
- Do not start big moves (new layers, splitting modules, renaming across the repo) inside a feature task; propose them as a roadmap step instead.

## 3. When unsure

Choose the smaller structure and say what would make the bigger one worth it ("extract a client interface when a second provider appears"). A missing abstraction costs a refactoring later; a wrong one costs every change until someone removes it.
