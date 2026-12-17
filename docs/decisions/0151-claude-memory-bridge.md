# 0151. A read-only bridge to the human's Claude Code notes, and one memory API

- Status: accepted
- Date: 2026-12-17

## Context

The human works in Claude Code too, and it keeps its own notes per repo (`~/.claude/projects/<repo>/memory/`: a `MEMORY.md` index and one note file each). Agents' scoped memory ([ADR 0125](0125-scoped-agent-memory.md)) is a separate store, so an agent working in a repo does not see what the human has already written down about it, and the human has no single place to read every agent's notes next to their own.

## Decision

- **Read-only, inside the memory feature.** The bridge is code in `src/features/memory/` (no new feature, no new layer): the pure rules in `domain/claude.ts`, the `ClaudeNotesSource` port in `ports/claude-notes.ts`, the disk reader in `adapters/claude-fs.ts` bound in `src/main/features.ts`. The reader opens files for reading only and never throws: a missing folder is `exists: false`, a note with broken frontmatter is listed with its file stem as name and its text as body, an unreadable file is left out.
- **Where the notes are.** `<config>/projects/<encoded repo>/memory/`, where `<config>` is `$CLAUDE_CONFIG_DIR` or `~/.claude` and the encoded repo is `resolve(path)` with every character outside `A-Za-z0-9` replaced by `-` (checked against real folders). A very long path that Claude Code encodes differently shows as `exists: false`, never as wrong data.
- **Three ways to read them, all grouped by project:** `GET /api/memory` (every agent's role and project topics grouped by the repo path in each project folder's `.path`, with the Claude notes of that repo; a folder with no `.path` is its own entry with `path: null`; a project with no agent topics and no Claude notes is left out), `GET /api/memory/claude?path=` (one repo, 400 without `path`), and `pnpm cli memory --projects` / `memory --claude [<path>]` (default: the current directory), each with `--json`. Known projects are the union of the agents' `.path` files, task workspaces and agents' `workspace` values. The route slot of a feature now also receives `{ agentsDir, memoryRoot }` (`RouteEnv`), because a memory route needs to find the agents.
- **An opt-in field, no agent has it.** `claude_memory: read` in `agent.md` (a string; any other value is off) asserts `claude_memory(Agent, read)`. An opted-in agent on a turn with a project gets a `### Claude notes (read-only, …)` section in its `## Memory` block: one line per note (file, type, description, else the index hook), at most 20 and then `…and N more`; bodies are never inlined. It reads one with `recall(scope: "claude", topic: <file>)`, `.md` optional; the topic must match `^[A-Za-z0-9._-]+$` and `MEMORY.md` is refused, so nothing leaves the notes folder. An unknown file answers with the list of notes. A turn with no project gets the existing no-project error.
- **The gate sees `recall(claude)`** (the tool term is already `[kind, scope]`). `rules/features/memory.pl` allows it only with the fact (rule `claude_memory/2`, strength `default`) and denies it otherwise, before the old `recall_own/1`. `recall(role)` and `recall(project)` are unchanged. `remember` and `forget` with scope `claude` answer `the claude scope is read-only` before they reach the gate.
- **Who should get it (recommended, not enabled).** `lead` and `architect`, the agents that decide what to build in a repo, would profit most from the human's notes. Native agents should never get it: their turns go to outside models, and the notes are private. None of the agents in `agents/` sets the field in this change; the human turns it on per agent. `test/agents-folder.test.ts` fails if an agent sets a value other than `read`.
- **Windows, proposed.** Claude Code on Windows keeps its notes under the Windows profile, which this server (on WSL) reaches as `/mnt/c/Users/<name>/.claude`. Reading them would be a second `ClaudeNotesSource` (or a configured `CLAUDE_CONFIG_DIR`) and an encoding check against real Windows folders; it is not built. For now point `CLAUDE_CONFIG_DIR` at that folder.
- **Privacy.** The notes are the human's private text. Anyone holding the server token can read them through `/api/memory` and the CLI, the same trust as the rest of `/api`; an opted-in agent's turn puts their one-line descriptions in its prompt, and a `recall` puts a body there. Nothing is written back, and command output of the real notes is not committed or put in docs.

## Consequences

- The human sees every agent's notes and their own side by side without leaving the server's API or CLI.
- A route slot with an environment argument means a feature route can read the agents folder; the feedback routes ignore it.
- A turn's project is the task's workspace (the main repo path, `app/scope.ts`), which is the folder Claude Code uses for the human's own sessions, not a `.claude/worktrees/*` path. A task run in a worktree still finds the notes of the main repo, as intended.
- No page view yet: the contract exports the types (`MemoryOverview`, `ClaudeNotes`) for it.
