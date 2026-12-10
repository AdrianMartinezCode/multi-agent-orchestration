# 0125. Scoped agent memory, loaded selectively

- Status: accepted
- Date: 2026-12-10

## Context

Each agent kept its notes in one `agents/<id>/memory/MEMORY.md`, appended by `remember` and put whole into every prompt. Notes about one repo (`my-app: run tests with pnpm test:unit`) showed up in turns about another, the file grew without bound, and it lived inside the repo, so `apply_update` had to keep it out of the way ([0095](0095-updates-keep-agent-notes.md)). Research ([docs/research/agent-memory](../research/agent-memory/README.md)) points one way: scope notes, keep an index in the prompt and load the rest on demand, cap sizes, and let humans promote notes into reviewed instructions.

## Decision

**Where.** Notes live outside every repo, in `<memory root>/<agent>/`. The root is an injected dependency: `data/memory` under the process root by default (like `data/agents.db`; `data/` is git-ignored), never worked out from `--agents`, or the folder given with `serve`, `run` or `memory --memory <dir>`. The server passes it to everything that loads agents: the dispatcher, the agent route, the agent list, metrics and instances. Sandboxes and tests pass their own folder (a `memory` folder in their data folder), so a demo never reads or writes the real notes. Rejected: `agents/<id>/memory/` (in the repo; updates and reviews fight over it), the task worktree (gone after the task, and per instance), and the SQLite store (notes should be plain files a human can read and edit).

**Scopes.** `role/<topic>.md` holds notes true in any project. `projects/<key>/<topic>.md` holds notes for one repo; `projects/<key>/.path` names the repo. The key is the repo folder's name, made safe as one path segment; when a second repo has the same name it gets `<name>-<6 hex of sha256(path)>`. A turn's project is the repo of its task's `workspace` ([0073](0073-task-workspace.md)), else the agent's own `workspace`, else none. A turn never sees another project's notes.

**Topic files.** Frontmatter `description`, optional `load: always`, and `modified`; then one `- note <!-- msg:<id> -->` line per note. Topic names are lowercase words joined by `-`, at most 48 characters, checked before any path is joined, so nothing escapes the folder.

**Selective loading.** The prompt's `## Memory` block lists the role topics and this turn's project topics, one line each with note count and date. Only `load: always` topics are inlined. The agent reads the others with `recall`.

**Tools.** `remember(note, scope, topic, description?, always?)`, `recall(scope, topic)` and `forget(scope, topic, note)`, with `scope` `role` or `project`. A note with the same text is not added twice, so a replayed turn ([0014](0014-atomic-turn-commit.md)) adds it once.

**Gate.** The terms carry the scope: `remember(role)`, `recall(project)`, `forget(role)`. The gate allows all three by `remember_own/1`, `recall_own/1`, `forget_own/1`. An agent's `restrict/3` can forbid one scope, such as `restrict(remember(project), deny, no_project_notes)`. A rule meant for every scope must say `remember(_)`; the bare atom `remember` no longer matches.

**Limits.** A note is at most 300 characters; a topic holds at most 30 notes; the index shows at most 40 topic lines, then asks the agent to consolidate; at most 60 `always` notes are inlined.

**Legacy and import.** While `agents/<id>/memory/MEMORY.md` has notes, it shows as the read-only role topic `legacy`, always inlined. `pnpm cli memory import [--agent <id>] [--dry-run] [--memory <dir>]` moves it: lines starting `<key>:`, `In <key>,` or `In <key>:` go to that project's `imported` topic with the prefix removed; every other line goes to the role topic `imported`. Known keys are the repo names of task workspaces in the store and of agents' workspaces; a name that stands for two repos is dropped, so its lines stay in role memory. Every non-empty line moves, headings and prose included, with a `- ` or `* ` bullet dropped; message tags and duplicates are kept and limits are not enforced. Then the legacy file and its empty folder are deleted, unless fewer lines were written than read: then the import stops and keeps the file.

**Viewing.** `pnpm cli memory [<agent>] [--json]` and `GET /api/agents/:id` (`memory`) show every scope, read-only.

## Consequences

- Prompts carry an index instead of every note; a project's notes reach only turns in that project.
- Any `remember` changes the system prompt, so a Claude session sees a new prompt hash on its next turn, as before.
- Follow-up: three agents still have a tracked `agents/<id>/memory/MEMORY.md`. After the server checkout has run the import, a separate change should `git rm` those files. It is not done here because the server checkout has local edits to them and `apply_update`'s autostash would conflict. Until then `pullUpdate` keeps ignoring `agents/*/memory/` ([0095](0095-updates-keep-agent-notes.md)).
- Deferred: search or embeddings over notes, automatic expiry of unused notes, and promotion of project notes into role notes or `agent.md`. A human still moves a lasting note into reviewed instructions.
