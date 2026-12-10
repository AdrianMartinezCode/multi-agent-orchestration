# 0126. Shared skills, and architecture sized to the project

- Status: accepted
- Date: 2026-12-10

## Context

The dev agents change code in any repo under `~`, but nothing tells them how much structure a change should bring. Research ([docs/research/adaptive-architecture](../research/adaptive-architecture/README.md)) found that models overengineer (Anthropic's own guidance; SlopCodeBench), that agents fail at compound refactorings and pass tests while doing so (RefactorBench, SWE-Refactor), that no source gives size thresholds for adding layers, and that following a repo's existing patterns and checking with tools beats more prose. It proposed phase 1: four skills for the dev agents and a reviewer lens.

The same method is needed by scout, architect, planner, builder, reviewer and verifier. Skills live in each agent's folder ([0078](0078-agent-skills.md)); shared skills were deferred "until two agents need the same skill" ([0085](0085-agent-events-shared-code.md)). That point is reached.

## Decision

**Shared skills.** `shared/skills/<name>/SKILL.md`, in the same format as an agent's own skills. An agent lists one in `skills:` as `shared:<name>`, next to its own (`skills: [frontend-design, shared:architecture-fit]`); a subagent file may list it too, if its agent does. The SDK runner loads `shared/` as a second local plugin, named after its folder, so the skill is `shared:<name>` to Claude Code as well, and enables only the listed ones. The gate's `own_skill/2` gets `shared:<name>` for the agent that lists it, and not the bare `<name>`, which could match an unlisted own skill of that name; other agents are still denied. The spec marks a shared skill with `shared: true` rather than its folder, so `GET /api/agents/:id` shows no absolute path. `shared/` must not get an `agents/`, `commands/` or `hooks/` folder, which Claude Code would read as plugin parts. Rejected: bare names resolving to the agent's folder first and `shared/` second (a name would change meaning when an own skill is added), and a root `skills/` folder (the plugin would be named after the checkout's folder, which differs between worktrees).

**Four skills**, written from the research:

| Skill | What it says | Attached to |
|---|---|---|
| `architecture-fit` | Read the project's tier from signals (T0 small, T1 growing, T2 structured, T3 tangled), never from size alone; what each tier allows; YAGNI and its refactoring exception; rule of three read with Metz; Anthropic's minimal-scope rules; justify every new file, layer or abstraction in one line | scout, architect, planner, builder, reviewer, verifier |
| `follow-conventions` | Find the nearest similar code and copy its shape; linter, formatter and written rules win over guesses; what to record and what not | scout, architect, builder, reviewer |
| `incremental-restructure` | Characterization tests first, one named refactoring per commit, never edit tests to pass, expand/migrate/contract, branch by abstraction, strangler fig, hotspot first, a roadmap of small green steps | architect, builder, verifier |
| `architecture-guardrails` | Boundary checks with a baseline that only shrinks (dependency-cruiser, ESLint suppressions, import-linter, ArchUnit freeze), from T2 only, with fix hints | architect, builder |

Each agent's prompt says when to load them. The tier is decided per task from what the agent reads; phase 2 (`repo_profile` and a shared profile per repo) will compute and store it.

**Reviewer lens `scope-and-abstraction`**, run on every review, with its own bar since its findings rarely have a failing input: a concrete element or change plus the tier rule or written convention it breaks. `bug-hunter`, `finding-validator` and the reviewer's report accept that bar for this lens only; the other lenses keep "a concrete failing input". It looks for files, layers, interfaces, options or dependencies the task did not need for the project's tier; changes beyond the request; behaviour changed inside a refactoring commit; in T1 and up, a third copy of the same logic with a clear shape.

## Consequences

- One skill file is read by six agents; changing it changes them all on their next turn.
- Native agents still get no skills.
- The tiers are this repo's synthesis; no source measures them.
- First real run, 2026-12-10, on a throwaway four-file Node CLI (one module, two tests, no CI), against a server started from this branch on its own database ($1.04 in all):
  - `builder` was asked for `--format text|json|csv` and `--since`. It kept everything in the existing files: a `switch` in `report()`, Node's own `parseArgs`, no new file or dependency, 9 tests passing, and it called the repo T0 in its report ($0.30). It never called the Skill tool: the skill descriptions and its prompt's rules were enough here. A one-off `query()` confirmed the `shared` plugin and its four skills are listed to the model.
  - `reviewer` on that branch: no findings; it judged the scope directly and skipped the skill and its subagents for a small diff ($0.33).
  - Negative control: a hand-made branch adding a `BaseFormatter`, a `FormatterRegistry`, four one-class files and a config module read from `TALLY_*` environment variables for one JSON output. `reviewer` loaded `shared:architecture-fit`, called the repo T0, ran the `scope-and-abstraction` hunter and returned three validated findings with the T0 rule each breaks and the fix (inline it in `report()`); it also found that `TALLY_CATEGORY_WIDTH` does nothing ($0.41).
- Second run, 2026-12-10, same setup ($1.06): a structured repo (users and projects resources in three layers, `AGENTS.md` rules, an ADR, a layer-check lint script, CI) and a "tangled" one (one 100-line untested `shop.js` with globals and the order total computed twice, the copies already drifted: Portugal shipping in only one).
  - Structured, "add tags": `builder` copied the pattern exactly (three files, route registered in `server.js`, service tests with `createMemoryDb`, lint green) without loading any skill; `AGENTS.md` was enough ($0.20). `reviewer` checked every written rule and called the repo T2, no findings ($0.22). It could not run `npm run lint`, which was not among its Bash commands; `reviewer` and `verifier` now have `npm run lint` and `pnpm lint`.
  - Tangled, "10% discount over $100": `builder` loaded `architecture-fit` and `incremental-restructure`, and called the repo T0, as the skill says for a small repo without tests. It pinned the current invoice text in a test before the change, added the discount to both copies rather than merging them (merging would change Portugal invoices), and reported the Portugal drift as a separate bug ($0.25). `reviewer` agreed: no findings, copying fine at T0, the drift noted ($0.37). `architecture-fit` now says that copies which have already drifted are a bug at any tier, to report, and that merging them is its own step.
  - This repo was too small to be T3, so the T3 procedure (characterization tests across a hotspot, named refactorings in their own commits) is still untested on a real tangled codebase.
  - Open: agents load the skills only when they judge a change needs them, so a builder may miss the T3 procedure on a messy repo. A run on a structured repo (does the diff copy its patterns?) and on an untested tangled one (characterization tests first?) is next; if the builder skips the skill there, make loading it an unconditional step.
- Not done here: `repo_profile`, the shared profile, verifier diff-budget and refactoring checks, the `restructure` workflow (phases 2 to 4 of the research).
