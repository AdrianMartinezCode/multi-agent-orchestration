# 0119. Verification-loop workflows

- Status: accepted
- Date: 2026-12-10

## Context

[ADR 0118](0118-workflow-kinds.md) gave `kind: verification-loop` a place but no keys, checks, router note or panel. A verification loop is a maker and one or more verifiers, repeated until every verifier passes or a limit is hit. Before building it we asked the `researcher` how such loops are built (task `t_d7a0b076`, $1.97, [research](../research/verification-loops/README.md)). Its findings that shape this decision:

- Every system pairs a verdict signal with a hard cap; Aider and CrewAI stop at 3, and at the cap Aider hands control back to the user.
- Models struggle to correct themselves without outside feedback; executable checks (tests, types, lint) should decide, model judges cover what can't be run.
- Separate verifiers run in a fresh context (Claude Code's `/code-review` subagent, ADK `include_contents='none'`).
- "A reviewer asked to find problems will always find something": not every finding should block.
- No-progress detection exists for actions (OpenHands' StuckDetector); the report's inference for findings is "same finding set twice in a row".
- Prompts do not stop reward hacking (METR: 70–80% with "do not cheat" on one task); tests and graders need structural protection.
- No tool we found shows an iteration counter, per-iteration verdicts or a diff of findings.

The report proposed a richer spec (`checks` run by the orchestrator, `pass_when`, `aggregation`, per-verifier `model`). We keep only what the lead can act on today without an engine ([ADR 0108](0108-workflows.md) left the engine for later), and what the page can derive without a schema change.

## Decision

**Keys.** `WORKFLOW.md` of a `kind: verification-loop` workflow may carry:

| Key | Values | Default |
|---|---|---|
| `max_iterations` | whole number 1–5 | 3 |
| `on_exhausted` | `escalate` (ask the caller, or the human: accept, one more iteration, stop), `fail`, `accept-with-findings` | `escalate` |
| `budget_usd` | positive number: all the loop's tasks together | none |
| `protected_paths` | list of paths or globs the maker must not change | `[]` |

Its root files may carry `role: maker | verifier`, `check: model | executable` (verifiers only, default `model`) and `criteria: <file of the workflow>`.

**Checks at load** (`AgentConfigError` naming file and field): exactly one maker and at least one verifier, each naming its `agent`, roles only at the root; a verifier is never the maker's agent (fresh context); `criteria` names a file of the workflow that has no role; the root keys' types and ranges.

**The router's note** tells the lead how to run the loop: maker task; then every verifier at once as fresh tasks with only the artifact, the criteria and its file (never the maker's reasoning or earlier verdicts); each result starts `Verdict: pass | fail | unknown`, then `- [blocking] …` / `- [minor] …` findings; pass when every verifier passes (minor never blocks, unknown is not a pass); otherwise the blocking findings, and only those, go back to the maker; stop early when the blocking findings are the same as the iteration before; at the limit or when stuck, do what `on_exhausted` says. Every task's first line is `Workflow: <name>, file: <path>, iteration: <n>/<N>`.

**Loop state on the page, with no schema change** (`src/workflow-kinds/verification-loop-runs.ts`): a run's subtasks, in creation order, are the maker's or a verifier's by the `file:` of their `Workflow:` line, else by agent; the iteration is `iteration: n` of that line, else counted from maker tasks. A verifier's verdict is the first line of its result (the reviewer's `no findings` / `N findings` also read); a list item without a severity is blocking; a verifier that failed or was canceled is `unknown`. Per iteration the view gives the verdict, the blocking findings and how many are new, fixed and still there against the iteration before. A run's outcome is `running`, `passed`, `accepted` (completed with blocking findings open), `exhausted`, `stuck`, `escalated` (waiting on its caller at the limit), `failed` or `canceled`; an open run gets a chip `make n/N` or `verify n/N`.

**The panel** (`VerificationLoopPanel`) draws the maker, the verifiers side by side with their check kind, the way back with the iteration cap, when it passes and stops and what happens then, the other files, and the newest five runs with their iterations, verdict chips and the findings sent back.

**Agents and a workflow.** A new `verifier` agent (Claude, `sonnet`, read-only by `rules/read-only.pl`, no delegation) checks one artifact against criteria and returns the verdict; its `verdict` skill says how (executable first, judge the rest, reward hacking is blocking, severity, the exact shape). `workflows/verify-change/` uses the kind: `builder` makes, `verifier` runs the checks (`executable`), `reviewer` judges against the criteria (`model`), at most 3 iterations, $8, escalate; team `dev` attaches it next to `dev-change`, which stays as it is.

## Consequences

- The loop runs as the lead reads it; nothing enforces the cap, the budget or protected paths beyond the delegation guards that already exist ([ADR 0067](0067-delegation-guards.md)). Enforcing `protected_paths` in the gate for the maker, and running executable checks by the orchestrator instead of an agent, are left for when a real run shows the lead or the maker skipping them.
- The page reads the loop from task inputs and results, so a lead that leaves out the `iteration:` header or a verifier that leaves out the `Verdict:` line still draws, less precisely (iterations counted from maker tasks, verdict `unknown`).
- Each verifier is a task with its own cost; the default of two verifiers and three iterations is up to nine tasks per run, which `budget_usd` caps.
- `verifier` is not a member of team `dev`; the lead reaches it through `verify-change`'s router.
