# How should coding agents pick and evolve a software architecture that fits a project's size and state?

As of December 2026. For the designer of a local multi-agent coding system (scout, architect, builder, reviewer, verifier, planner).

## Summary
The primary sources agree on direction but give almost no numbers. Build only what is needed now. Do not count work that makes code easier to change as speculative.[1] Prefer duplication to a premature abstraction.[2] Start as a well-modularized monolith and add structure when the code shows the need.[3] No primary source read gives LOC, file, contributor or entity thresholds for adding layers, DI, ports-and-adapters, DDD or vertical slices, and none gives a tiered model. The tiers at the end are this report's own synthesis. Messy code should be restructured in small steps that keep the system green and releasable: strangler fig, branch by abstraction, parallel change, preparatory and opportunistic refactoring, with characterization tests first and refactoring kept apart from behavior changes.[4][5][6][7][8][9] Several guardrail tools have a documented baseline, so legacy violations are tolerated and only new ones fail: dependency-cruiser, ArchUnit and ESLint bulk suppressions.[10][11][12] That makes it cheap to add them to an existing repo. To learn an existing architecture, agents should read human-written maps (ARCHITECTURE.md, ADRs, AGENTS.md) and a dependency graph.

## 1. Scale-appropriate architecture

**Key recommendations.**
- **YAGNI.** Martin Fowler defines YAGNI as not building now "some capability we presume our software needs in the future".[1] He names four costs of building it anyway: build, delay, carry (added complexity) and repair.[1] He says YAGNI "does not apply to effort to make the software easier to modify."[1] Refactoring and tests are therefore never "speculative".
- **Design Stamina Hypothesis.** Fowler argues that a project with no design starts faster but slows down as the code deteriorates, and that there is a payoff line past which good design pays for itself.[13] He places that line at "usually weeks not months".[13] He calls the hypothesis a conjecture with "no objective proof".[13] Below the line, trading design for speed may be worth it.[13] Above it, neglecting design delays delivery.[13]
- **Monolith first.** Fowler advises against starting with microservices, even for systems expected to grow big.[3] He recommends a monolith built with careful modularity "both at the API boundaries and how the data is stored", so it can be split later.[3] He gives no size threshold and says he lacks enough anecdotes for a firm rule.[3]
- **Wrong abstraction.** Sandi Metz writes that "duplication is far cheaper than the wrong abstraction".[2] When an abstraction has gone wrong, her remedy is to inline it back into each caller, delete what each caller doesn't need, and then re-extract.[2]
- **Rule of three.** This rule (tolerate two copies, refactor on the third) is attributed to Don Roberts via Fowler's *Refactoring*.[15] That attribution comes from a secondary source only.[15] It is compatible with Metz if the count is read as a minimum before extracting, not a trigger.
- **Vertical slices.** Jimmy Bogard's vertical slice architecture says "Minimize coupling between slices, and maximize coupling in a slice".[14] Each slice can start as a simple transaction script and be refactored toward patterns as code smells appear.[14] He assumes the team can recognize smells and refactor.[14]
- **"Make the change easy, then make the easy change."** This framing of preparatory refactoring is quoted on Fowler's preparatory-refactoring page and attributed to Kent Beck (see section 2).[7]

**Numeric thresholds.** The only one found is Fowler's design payoff at "weeks not months", which is unproven.[13] No LOC, file, module, contributor, change-frequency or entity thresholds were found in any source read.

**Tiered model.** Not found in primary sources.

**What can be automated.** The sources describe judgement calls, not measurable triggers. This suggests agents should use observable signals instead of size alone: repeated duplication, recurring smells, and change hotspots (section 3). That is an inference.

## 2. Incremental restructuring of messy code without breaking it

| Technique | When to use | Recommended sequence | Numbers |
|---|---|---|---|
| Strangler fig (Fowler) | A legacy system "they can't patch any more" where a one-shot rewrite is risky[4] | Find seams. Build small new parts alongside the legacy code. Move behavior over bit by bit. Use temporary transitional architecture so old and new coexist. Fowler says his four activities are not a strict sequence.[4] | not found |
| Branch by abstraction (Fowler) | Replacing a widely used module, library or framework while the system "builds and runs correctly at all times"[5] | 1) Add an abstraction layer for one client's interaction with the supplier. 2) Move all clients onto it. 3) Build the new supplier behind it; feature flags allow comparison. 4) Switch over, then delete the old supplier and optionally the layer.[5] | not found |
| Parallel change / expand–contract (martinfowler.com) | Interface, signature, DB, API or deployment changes that would break callers[6] | Expand (support old and new together), migrate the clients, contract (remove the old). The code can be released in any phase.[6] | not found |
| Preparatory refactoring (Fowler) | A feature is hard to add to the current structure | Write the end-to-end test and skip it. Refactor in small steps with tests green. Make the feature change. Unskip the test. Wear one "hat" at a time: refactoring changes must preserve observable behavior.[7] | "Some take a few minutes, some can take days."[7] |
| Opportunistic refactoring (Fowler) | Continuously, whenever code is unclear | Fix it "right there and then - or at least within a few minutes". Refactor only when tests are green. Add a test where coverage is weak. Avoid rabbit holes. Long-lived branches and strong code ownership discourage this.[8] | "within a few minutes"[8] |
| Characterization tests and seams (Feathers) | Changing code that has no tests | A seam is "a place where you can alter behavior in your program without editing in that place".[16] A characterization test "characterizes the actual behavior" of code.[9] Write an assertion you know will fail, let the failure show the real behavior, then change the test to expect it.[9] | not found |
| Mikado method | Restructurings that take days or weeks with hidden dependencies | The official site describes a graph that splits the work into small pieces.[17] The step procedure is in the Brolund/Ellnestam book, which was not read. | not found |
| Tidy First? (Beck, 2023) | Separating structure ("tidying") from behavior changes | Not verified. Secondary summaries say tidyings go in their own PR or commit, usually before the behavior change. Beck's own text could not be fetched. | not found |

**Sequencing across sources.**
1. Get a safety net first: characterization tests on untested code, and refactoring only on green tests.[8][9]
2. Separate structural changes from behavior changes. The two-hats rule is primary.[7] Beck's separate-PR rule is unverified.
3. Prefer steps that keep the system buildable and releasable at every point. Branch by abstraction and parallel change both state this as their goal.[5][6]

No source gave a commit or step size beyond the time phrases in the table.

**What can be automated.** Every technique above ends each step on a green build. This suggests a verifier agent can gate each step mechanically (tests pass, build succeeds) and a planner can encode expand → migrate → contract or the branch-by-abstraction phases as separate plan items. That is an inference.

## 3. Architecture fitness functions and guardrails

Thoughtworks defines them this way: "Fitness functions describe how close an architecture is to achieving an architectural aim."[18] The Ford/Parsons/Kua book's own definition was not verified.

| Tool | Language | Checks | Baseline / ratchet |
|---|---|---|---|
| dependency-cruiser | JS/TS | Dependency rules (rule types not verified in pages read). Graph output as dot, mermaid, json, csv or html.[27] | Yes. `--baseline` writes `.dependency-cruiser-known-violations.json` and `--ignore-known` ignores those violations. `--baseline-mode shrink-only` lets the baseline only shrink.[10] |
| ArchUnit | Java | Package and class dependencies, layers, slice cycles, containment, inheritance, annotations[11] | Yes. `FreezingArchRule.freeze(rule)` stores existing violations and reports only new ones. The store shrinks as violations are fixed. Set `allowStoreUpdate=false` for CI.[11] |
| ESLint bulk suppressions | JS/TS (any error-level rule) | Applies to whatever rules are configured | Yes. `--suppress-all` / `--suppress-rule` write a committed `eslint-suppressions.json`. Only "error" rules are suppressed, not "warn". Once a suppressed violation is fixed, ESLint fails until `--prune-suppressions` removes the stale entry.[12] |
| eslint-plugin-boundaries | JS/TS | Which element types may depend on which[19] | No baseline of its own.[19] Using ESLint bulk suppressions with it is an untested inference. |
| Nx `@nx/enforce-module-boundaries` | JS/TS monorepos | Tag-based `depConstraints` (source tag → allowed tags), per search snippet only | not verified |
| madge | JS/TS | `--circular` finds cycles[20] | Not documented[20] |
| import-linter | Python | not verified (docs returned 404) | not verified |
| ArchUnitTS | TS | not researched | not researched |

**Hotspots and coupling.** Tornhill's hotspots are "complicated code that you have to work with often".[21] According to CodeScene's docs, complexity is estimated from file size in lines of code and effort from change frequency.[21] His open-source code-maat mines version-control logs for revisions, churn, change coupling, ownership and age.[22] Its default filters are `--min-revs` 5, `--min-shared-revs` 5, `--min-coupling` 30%, `--max-coupling` 100% and `--max-changeset-size` 30.[22] These are tool defaults, not recommended architecture thresholds. No hotspot score threshold was found.

**Cheap to add incrementally.** Based on the documented baseline features, dependency-cruiser, ArchUnit and ESLint bulk suppressions support the "legacy tolerated, new violations fail" pattern out of the box.[10][11][12] Their docs don't give a CI recipe, so running them that way in CI is an inference. madge and eslint-plugin-boundaries document no baseline.[19][20]

## 4. Detecting a project's existing architecture and conventions

- **ARCHITECTURE.md (matklad, 2021).** matklad recommends this file for projects of roughly 10k to 200k lines of code.[23] He says "Keep it short: every recurring contributor will have to read it".[23] It should contain a codemap answering "where's the thing that does X?", named key files, modules and types, architectural invariants including absences (for example, nothing in the model layer depends on the views), layer boundaries and cross-cutting concerns.[23] It should be "a map of a country, not an atlas of maps of its states".[23] He advises against keeping it in sync with the code.[23] Revisit it a couple of times a year.[23]
- **ADRs (Nygard, 2011).** An ADR has a title, context, decision, status (proposed, accepted, deprecated, superseded) and consequences.[24] "The whole document should be one or two pages long."[24] ADRs are numbered sequentially, numbers are never reused, and reversed decisions are marked superseded, not deleted.[24]
- **AGENTS.md.** This is plain Markdown with no required fields.[25] Suggested sections are an overview, build and test commands, code style, testing and security.[25] Agents read the nearest file in the directory tree, so the closest file wins.[25] agents.md gives no length guidance.[25] Its claim of use in "over 60k open-source projects" is self-reported.[25]
- **Dependency-graph maps.** Aider builds a repository map of key classes, functions and signatures. It ranks them with a graph algorithm in which each file is a node and edges are dependencies, within a default budget of 1k tokens.[26] dependency-cruiser can emit the existing graph for visualization.[27]
- **Automated architecture recovery.** Not verified (see Confidence and gaps).

**Numbers.** 10k to 200k LOC for ARCHITECTURE.md, one or two pages per ADR, and a 1k-token default for Aider's map.[23][24][26] No length guidance was found for AGENTS.md.

**Not found.** No sources were gathered on inferring folder and naming patterns or on reading linter, formatter or editorconfig files as convention sources.

## Implications for agents

These rules are this report's synthesis from the findings above, not rules any single source states. The tiers are proposed because no primary source supplies a tiered model. Size boundaries are deliberately expressed as signals rather than LOC counts, since no source gives LOC thresholds. The one partial exception is matklad's 10k LOC lower bound for writing an ARCHITECTURE.md.

**All tiers**
- Scout: read ARCHITECTURE.md, ADRs, AGENTS.md (nearest file wins) and the existing linter configs before proposing structure. Build a dependency-graph map (Aider-style or dependency-cruiser), and treat any inferred layering as a hypothesis to confirm.
- Builder: wear one hat at a time, so refactoring steps preserve behavior. Putting refactoring and behavior changes in separate commits is this report's suggestion. Refactor only on green tests. Every step must leave the build green.
- Reviewer: reject speculative capability (YAGNI). Do not reject refactoring or tests as speculative, since YAGNI explicitly excludes them.[1]

**Tier 0: script or small project (no ARCHITECTURE.md yet; few files; one author)**
- No layers, DI containers, ports-and-adapters or DDD. Allow duplication. Extract only when the same logic appears a third time and the shared shape is clear (rule of three plus Metz).
- Planner: favor speed. The Design Stamina payoff is "weeks not months", so revisit the decision if the project lives that long.[13]

**Tier 1: growing single app (multiple features; duplication or smells recurring)**
- Organize by feature (vertical slices) and start each slice as a transaction script. Introduce an interface only at a real seam: an external dependency, a test boundary, or a second implementation.
- If an abstraction is fighting its callers, inline it and re-extract (Metz).[2]

**Tier 2: structured codebase (about 10k+ LOC, documented modules or layers)**
- Follow the existing conventions. The architect writes specs within the documented boundaries, and new boundaries need an ADR.
- Add guardrails with a baseline: dependency-cruiser `--baseline` / `--ignore-known`, ArchUnit `freeze`, or ESLint bulk suppressions. Existing violations are tolerated, new ones fail, and the baseline only shrinks.[10][11][12]
- Verifier: run the boundary check in CI on every change.

**Tier 3: messy or legacy codebase (no tests, tangled dependencies)**
- First write characterization tests around the change point. Find a seam, then make the change easy, then make the easy change.[7]
- For large replacements, use branch by abstraction or strangler fig. For breaking interface changes, use expand → migrate → contract. Each phase is a separate planner step, and each must stay releasable.
- Choose where to clean up by hotspot (change frequency × complexity, from git history), not by overall ugliness. Use opportunistic, minutes-scale cleanups during feature work, and freeze the remaining violations in a baseline.
- Modular monolith over services: add module boundaries "at the API boundaries and how the data is stored" before considering any split.[3]

## Where sources disagree
- **Rule of three vs Metz.** The rule of three says extract on the third copy.[15] Metz says tolerate duplication until the right abstraction is clear.[2] This report reads them as compatible: three copies is a minimum, not a trigger.
- **matklad vs agent needs.** matklad says not to keep ARCHITECTURE.md in sync with the code,[23] but agents act on whatever the text says. No source resolves this tension. Pairing the document with mechanical boundary checks is this report's suggestion.

## Confidence and gaps
- Scale guidance (YAGNI, monolith first, wrong abstraction, design stamina): medium-high. These are primary author pages, but they are opinion and heuristics, not empirical studies.
- Restructuring techniques and sequencing: high for the Fowler pages. Low for Tidy First and Mikado, since primary text was not read. The Feathers material is primary quotes relayed by secondary pages.
- Guardrail baselines: high for dependency-cruiser, ArchUnit and ESLint (primary docs). Not verified for import-linter, Nx and ArchUnitTS.
- Automated architecture recovery (unverified): search summaries say that Garcia, Ivkovic and Medvidovic (ASE 2013) and later follow-ups (ICSE 2015, TSE 2017) found low accuracy even for the best techniques (ACDC, ARC). The papers were not read, so this report does not rely on it.
- Not found: numeric thresholds (LOC, files, contributors, entities, change frequency) for introducing layers, DI, ports-and-adapters, DDD or slices; any published tiered model; a hotspot score threshold; tools that infer naming or folder conventions; length guidance for AGENTS.md.
- Single-source or weak claims: Fowler's "weeks not months" quote (it came through a paraphrasing fetch); the rule-of-three attribution; the Nx `depConstraints` details (snippet only); Beck's quote attribution (via Fowler's page only).

## Sources
1. https://martinfowler.com/bliki/Yagni.html
2. https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction
3. https://martinfowler.com/bliki/MonolithFirst.html
4. https://martinfowler.com/bliki/StranglerFigApplication.html
5. https://martinfowler.com/bliki/BranchByAbstraction.html
6. https://martinfowler.com/bliki/ParallelChange.html
7. https://martinfowler.com/articles/preparatory-refactoring-example.html
8. https://martinfowler.com/bliki/OpportunisticRefactoring.html
9. https://alvarogarcia7.github.io/blog/2016/04/18/quote-characterization-tests/
10. https://github.com/sverweij/dependency-cruiser/blob/main/doc/cli.md
11. https://www.archunit.org/userguide/html/000_Index.html
12. https://eslint.org/docs/latest/use/suppressions
13. https://martinfowler.com/bliki/DesignStaminaHypothesis.html
14. https://jimmybogard.com/vertical-slice-architecture/
15. https://en.wikipedia.org/wiki/Rule_of_three_(computer_programming)
16. https://martinfowler.com/bliki/LegacySeam.html
17. https://mikadomethod.info
18. https://www.thoughtworks.com/en-us/insights/articles/fitness-function-driven-development
19. https://github.com/javierbrea/eslint-plugin-boundaries
20. https://github.com/pahen/madge
21. https://docs.enterprise.codescene.io/versions/3.4.0/guides/technical/hotspots.html
22. https://github.com/adamtornhill/code-maat
23. https://matklad.github.io/2021/02/06/ARCHITECTURE.md.html
24. https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions
25. https://agents.md
26. https://aider.chat/docs/repomap.html
27. https://github.com/sverweij/dependency-cruiser
