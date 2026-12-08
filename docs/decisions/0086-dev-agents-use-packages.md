# 0086. The dev agents use their own rules, tools and events

- Status: accepted
- Date: 2026-12-08

## Context

Phases 1 to 5 of [docs/research/agent-packages](../research/agent-packages/README.md) ([0081](0081-runner-registry.md)–[0085](0085-agent-events-shared-code.md)) let an agent folder hold `agent.ts`, `rules/*.pl` and `events.json`, but no agent in `agents/` used them: each was only `agent.md` (plus subagents, skills and knowledge for some). Several prompts state limits that nothing enforced ("you never edit files", "never build without…", "write the spec to `runs/<id>/SPEC.md`"), and three agents spend turns finding a repo's commands by reading manifests one by one.

## Decision

Each dev agent ([0076](0076-dev-agent-roster.md)) gets what its prompt already asks for, and nothing its prompt does not:

- **Rules** (`agents/<id>/rules/*.pl`, restrict-only, [0083](0083-agent-rules-restrict-only.md)) turn the prompts' limits into decisions:
  - `scout`, `reviewer`: no edits (`read_only`); a reviewer's subagents act as the reviewer, so they cannot edit either.
  - `architect`: edits only under `runs/` in its worktree (`spec_only`); tasks only for `scout` or `researcher`.
  - `researcher`: edits only under `runs/` (`runs_only`).
  - `lead`: tasks only for `architect`, `builder`, `reviewer` (`flow_agents_only`); no edits (`no_code`).
  - `builder`, `debugger`: no `git commit --no-verify` or `-n` (`no_verify_skip`), since `git commit` is an allowed prefix and would otherwise allow it.
  - All but `architect` and `lead` hand no task on (`no_delegation`): their prompts never delegate.
- **Code tools** (`agent.ts`, [0082](0082-agent-code-tools.md)), read-only, from `shared/` ([0085](0085-agent-events-shared-code.md)):
  - `repo_commands(path)` (`builder`, `debugger`, `reviewer`, `architect`): the install, test, typecheck, lint and build commands from `package.json` (with the package manager from the lockfile), `pyproject.toml`, `Cargo.toml`, `go.mod` and the Makefile.
  - `repo_outline(path, depth)` (`scout`, `architect`): key files, tracked file counts per folder and per extension.
  - `search_knowledge(query)` (`researcher`, in its own `agent.ts`): lines in its `knowledge/` notes holding every query word. That `agent.ts` imports only types (`satisfies AgentDefinition`, no `defineAgent`), because `pnpm sandbox:tasks` copies the folder elsewhere, where a relative runtime import would not resolve.
  - `path` is the absolute worktree path; Claude agents see it as their working directory. The tool only reads manifests or runs `git ls-files`.
- **Events**: `agents/debugger/events.json` declares the webhook `debugger.ci`, enabled by `WEBHOOK_DEBUGGER_CI_SECRET`. Its body is the symptom; the thread is tainted, so each command and edit asks the human. No schedules: each would start a paid Claude turn on its own.
- **Not used yet**: `context`/`afterTurn` hooks and `runner: code`. No agent has a need a hook or its own runner fills; the lead stays rules-only.
- Each prompt names its new tool in one line; `tsconfig.json` now type-checks `agents/` and `shared/`.

## Consequences

- A prompt limit that a model ignores is now denied by the gate and shows as `<id>:<rule>` in the log and on the page.
- Changing a dev agent's flow (the lead tasking `scout`, the builder asking for a task) needs its rules file edited along with its prompt.
- Without `WEBHOOK_DEBUGGER_CI_SECRET`, every start prints that `debugger.ci` was skipped.
- `test/dev-agents-packages.test.ts` checks each rule, tool and the webhook against the real folder.
