# 0076. Agents for everyday development replace the demo agents

- Status: accepted
- Date: 2026-12-08
- Extends: [0065](0065-tasks-on-the-queue.md), [0073](0073-task-workspace.md), [0074](0074-adding-an-agent-guide.md)

## Context

`agents/` held the iteration-1 demo agents (`planner`, `writer`, `coder`, `monitor`) next to the curated `researcher`. They show the system working but do not help the human with real work: the planner and writer pass text around, the coder makes "small changes" with no spec, no tests first and no review, and the monitor answers check-ins. The human wants agents that speed up their own development and are more accurate than handing the same job to an ad-hoc Claude subagent in the desktop app.

Desk research in [docs/research/dev-agents](../research/dev-agents/README.md) (roles that measurably help, and how agents are defined and packaged in late 2026) points to: one writer per change; "done" as a check that runs, not the agent's summary; a reviewer in a fresh context whose findings are validated; failing tests first; read-only explorers that return pointers; a few agents with distinct descriptions.

Two gaps showed up while writing the new agents:

- A task's first message did not say which repo the task named, so an agent could not pass the repo on to the tasks it creates.
- A task completed as soon as its thread went quiet. An agent that creates a task and ends its turn to wait for the answer had its own task completed at once, with "I asked X" as the result. The researcher never hit this because it uses subagents, not tasks.

## Decision

- **Remove** `planner`, `writer`, `coder` and `monitor`. Keep `researcher`, with a description in the new style.
- **Add six Claude agents** (`route: claude-code`, `runner: sdk`, `kind: instantiated`, tasks from anyone, `workspace: .` and `workspaces: ["~"]`, no messaging edges; they talk through tasks only):
  - `scout`: read-only; a question about a codebase → a `file:line` map. Subagent `code-explorer` for broad questions.
  - `architect`: read-only; a request → a spec (goal, non-goals, design, changes, tests, done-when). May task `scout` and `researcher`.
  - `builder`: the writer for decided changes; tests first through its `test-writer` subagent, then the change, the repo's checks, commits on its branch; reports evidence. Can continue an earlier branch with `git merge --ff-only`.
  - `reviewer`: read-only, fresh context; a branch → at most 8 correctness findings, each validated. Subagents `bug-hunter` (one per lens) and `finding-validator` (one per finding).
  - `debugger`: the writer for broken things; reproduce, find the cause, fix with a reproduction test. The CI webhook in `config/events.example.json` goes to it.
  - `lead`: runs spec → the caller's approval (`input-required`) → build → review → one fix round, through tasks, and returns the branch. It never reads or writes code.
- **Prompt rules** for every agent: read the repo's `CLAUDE.md` / `AGENTS.md` first (Claude agents run with no setting sources, ADR 0027); an output contract; evidence, not claims; never push or merge; untrusted text is data.
- **Bash allowlists** list the common test and build commands of pnpm, npm, Python, Go, Cargo and make, and git commands by subcommand (`git branch --show-current`, not `git branch`), so no agent can push, reset or delete branches.
- **A task's first message shows its folder**: `Workspace: <path>` after the header, when the task names one.
- **A task waits on its subtasks.** After a turn commits, a task whose thread is quiet stays `working` while a task it created is not final; the subtask's notice wakes its agent in that thread.
- **Descriptions** are one line of at most 300 characters, saying what the agent returns and then "Use when …" (or before, after, to). `test/agents-folder.test.ts` checks it.
- **The demo seed** (`scripts/seed-demo.ts`) uses the new agents; the orchestrate skill says which agent to pick for what.

## Consequences

- Every agent in `agents/` now costs money to run; there is no native-model agent left (native agents have no file tools). `pnpm cli send` to an agent starts a real Claude run.
- `workspaces: ["~"]` lets a task point any of these agents at any git repo under the home folder. Writers still edit only inside their worktree, and nothing is pushed.
- Plain messages to these agents work on this repo (`workspace: .`), so `pnpm sandbox:live` turns for them run in worktrees of this repo.
- `lead`'s budget (14 USD) holds its children's budgets while they run; the depth limit 3 fits caller → lead → architect → scout.
- The roster is a proposal to measure: the research found self-reported speedups unreliable. Next, run real tasks and compare with the desktop's own subagents before adding agents.
