# 0034. Rules in rules/*.pl, reloaded on change, read-only to agents; one gate

- Status: accepted
- Date: 2026-12-01
- Supersedes: the "ordered rule table in `src/gate.ts`" part of [0012](0012-gate-async-rule-table.md)

## Context

E2 (ADR 0033) put the gate in `rules/gate.pl` and `rules/reach.pl`, but read the files once and kept the TypeScript rule table beside it. Agent folders apply edits on the next turn, and the rules should too. Two gates that must agree would drift, and the contract cases in `test/gate.cases.ts` are already the spec any gate must meet.

## Decision

- **Rules live in `rules/*.pl` at the project root**, next to `agents/`. `startStack` takes an optional `rulesDir` that defaults to `rules/` beside the agents folder.
- **Reload on change.** `PrologRules` (`src/prolog/rules.ts`) builds a signature from each `*.pl` file's name, size and modification time on every decision. When the signature changes, it re-consults every file.
  - If the files do not load (a syntax error, or a missing folder), every decision is `deny` / `rules_error/0` until the signature changes again.
  - The load error prints once per change, not once per decision.
  - A file that is deleted keeps its clauses loaded until the process restarts; editing a file replaces its clauses.
- **Read-only to agents.** Native agents have no file tools. Claude agents' edit tools work only inside their worktree (`edit_in_workspace/2`), and their Bash is limited to the prefixes people list in `bash:`. A prefix that runs code (the demo coder's `node`) could still write outside the worktree, so `bash:` lists are part of this guard.
- **One engine, one gate per process.** `startStack` starts one `PrologEngine`, and `prologDeps` builds the gate and `reaches` over it. The native runner, `/gate` and agentbus all use that gate. `createApp` now requires `gate` and `reaches`; it has no default gate.
- **Agent specs per decision from disk.** `loadSpecs(agentsDir)` reads every agent folder on each decision and leaves out a folder whose `agent.md` does not load, so one broken agent does not deny everything.
- **Reachability in the API.** `GET /api/agents` adds `reaches`: the other agents each agent can reach via `reachable/2` (itself excluded), sorted. The page card shows it after `can message`. If the rules fail, `reaches` is empty.
- **The TypeScript rule table is deleted** (`src/code-rules.ts`, the table and `gate` in `src/gate.ts`). `src/gate.ts` keeps `Gate`, `GateInput`, `ruleName` and `describeDecision`. Tests use the Prolog gate over `rules/`, with one engine per test file (`test/prolog.ts`).

## Consequences

- Editing a rule takes effect on the next decision, like `agent.md`. A typo denies everything until it is fixed, which is safe and loud.
- Keeping `rules/` out of agents' reach depends on the `bash:` lists; tainted threads and approvals (iteration 5) tighten it.
- There is no fallback gate. Any future gate must pass `test/gate.cases.ts`.
- Each decision stats the rule files and reads every agent folder. That is fine at this scale; a cache keyed on modification times can come later if needed.
- Two `PrologRules` over different folders on one engine would replace each other's clauses (files are consulted by name). The process has one; tests that use other folders start their own engine.
