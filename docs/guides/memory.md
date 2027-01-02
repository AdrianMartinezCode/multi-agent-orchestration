# Agent memory

Agents keep short notes between turns with `remember`. Notes have a **scope**:

- **Role** notes are true in any project ("check the topics before adding one").
- **Project** notes are true in one repo ("my-app runs its tests with `pnpm test:unit`"). They load only when the agent works on that repo.

The design is in [ADR 0125](../decisions/0125-scoped-agent-memory.md).

## Where notes live

```
data/memory/<agent>/role/<topic>.md
data/memory/<agent>/projects/<key>/<topic>.md
data/memory/<agent>/projects/<key>/.path      # the repo's absolute path
```

`data/memory` sits under the folder the server or CLI runs from (like `data/agents.db`), whatever `--agents` says, and is not in git. Pass `--memory <dir>` to `serve`, `run` or `memory` to use another folder; the sandbox scripts pass a `memory` folder inside their own data folder, so demos never touch real notes.

The key is the repo folder's name. If two repos share a name, the second gets a short hash suffix, such as `my-app-3f9a1c`.

A linked git worktree has no folder of its own: its project notes are those of the repo's main worktree ([ADR 0217](../decisions/0217-worktree-project-notes.md)). Only the top folder of a worktree maps this way. A subfolder (of a worktree too), a plain folder, a separate repo nested inside another, a submodule, a worktree of a bare repo, a missing path or a git failure keeps the path as given. Only memory does this: the agent still works in the worktree.

An eval trial's throwaway repo, under `evals/workspaces/`, keeps no project memory, and neither does a worktree of it ([ADR 0218](../decisions/0218-eval-trials-keep-no-project-memory.md)). `remember` with scope `project` answers that nothing was saved; `recall`, `forget`, the prompt block, `memory import` and the memory overview act as without a project. Role notes work as usual. Folders an earlier trial left stay on disk, unread.

A trial that replays a real repo works in a git worktree of it under `evals/workspaces/`. It reads that repo's project notes (`recall`, the prompt block, the Claude notes) and changes none: `remember` and `forget` with scope `project` answer that nothing was saved or removed, the prompt block says the notes are read-only, and `memory move-worktrees` leaves a folder stored under a trial's path where it is. A server worktree made from such a trial folder is not recognised as a trial's.

A topic file looks like this:

```markdown
---
description: How this repo runs its tests
load: always
modified: 2026-12-10T12:00:00.000Z
---
- Run pnpm test before committing. <!-- msg:... -->
```

You can edit these files by hand. `load: always` puts the notes in every prompt; without it the prompt lists only the topic, and the agent reads it with `recall`.

## What a turn sees

The `## Memory` block of the prompt lists the role topics and the topics of this turn's project: the task's `workspace`, else the agent's own `workspace` (a worktree counts as its repo). Another project's notes never appear. A turn with no workspace sees role notes only.

## When agents write notes

Every agent's prompt ends its task with one step: save at most two notes with `remember`, and only when something taught you one. The triggers are a denied command and what worked instead, a repo command, path or convention found the hard way, a correction from the caller, a reviewer or the human, and an approach that failed. Use scope `project` when the note holds only for this repo, `role` otherwise. The `## Memory` block says the same and adds the other half: before starting, `recall` each listed topic whose description matches the task. A topic is only an index line until the agent recalls it. The design is in [ADR 0150](../decisions/0150-agents-write-notes.md).

## Claude Code's own memory

Claude Code keeps its own notes per project in `<config>/projects/<encoded path>/memory/`. Agents do not use them:

- Auto memory is off in both Claude runners: `autoMemoryEnabled: false` in the turn's settings and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` in its environment. The agentbus notes above are the agent's only memory, and the prompt says so.
- The human's own notes are private. The gate denies reading a path under `.claude/projects/` that reaches a `memory` folder (Read, LS, NotebookRead, an absolute Glob pattern, a Grep or Glob rooted at `.claude`, and any Bash command naming one) as `claude_memory_path/1`, an `invariant` rule no team or agent file can loosen. A session's `tool-results/` folder stays readable.
- A custom `CLAUDE_CONFIG_DIR` without `.claude` in its path is not covered, and a search rooted above `.claude` (Grep path `/home/u` with a `**/memory/*.md` glob) can still reach the notes. A later change will offer the human's notes to agents read-only, through a tool.

The design is in [ADR 0149](../decisions/0149-one-memory-for-claude-agents.md).

## The tools

| Tool | What it does |
| --- | --- |
| `remember(note, scope, topic, description?, always?)` | Adds a note. A new topic needs a `description`. |
| `recall(scope, topic)` | Returns a topic's description and notes. |
| `forget(scope, topic, note)` | Removes the one note that contains `note`; a note whose whole text is `note` wins. |

Limits: 300 characters per note, 30 notes per topic, 40 topics in the index, 60 inlined `always` notes.

## Rules

The gate sees `remember(role)`, `recall(project)`, `forget(role)` and so on, and allows them by default. To stop an agent from writing project notes, add to its `rules/*.pl`:

```prolog
restrict(remember(project), deny, no_project_notes).
```

To match every scope, write `remember(_)`, not `remember`.

Notes can also come from feedback on an agent's results: the `feedback` agent proposes them with `amend_memory`, the rated agent reviews each one (the human decides when it is unsure or the review fails), and each carries the feedback id in its tag (`<!-- msg:fb_… -->`). See [Feedback](feedback.md#who-approves-a-note).

## Looking at notes

```
pnpm cli memory                  # one count line per agent
pnpm cli memory builder          # every scope and topic of one agent
pnpm cli memory builder --json   # the same view the API returns
```

The agent drawer on the page reads the same view from `GET /api/agents/:id` and shows it as its own **Memory** section, above "Raw definition", with an "Open in Memory ›" link.

The **Memory** section of the page ([ADR 0152](../decisions/0152-memory-view.md)) shows every agent's notes next to the human's Claude Code notes, read-only. `/memory` lists repos (By project: one card per agent, then a dashed "Claude Code (your notes)" card); `/memory?by=agent` lists agents (role notes, then a card per repo). `?project=<key>` or `?agent=<id>` picks one, and `&q=<text>` filters topic names, descriptions and note text. It reads `GET /api/memory`.

## Changes from outside sessions

An outside Claude session on `/mcp/external` (or the stdio bridge) can review any agent's notes and propose a fix ([ADR 0169](../decisions/0169-outside-memory-changes-human-confirms.md)). It has four tools:

- `list_memory { agent, scope?, project?, topic? }` lists notes with an id, topic, origin task, date, whether a change is pending and `read_only` (the `legacy` topic).
- `read_memory { agent, note_id }` returns one note and its topic's description.
- `edit_memory { agent, note_id, text }` and `delete_memory { agent, note_id }` only **propose**. The note changes after the human confirms that one change, on the Memory page ("Pending changes" above the cards, Confirm or Reject) or at the terminal:

```
pnpm cli memory changes [--all] [--json]       # waiting changes (--all: decided ones too)
pnpm cli memory confirm <id>                   # apply it, once
pnpm cli memory reject <id> [--reason <text>]  # drop it
```

Confirm reads the note again: when it is gone or says something else than when it was proposed, the change is marked `stale`, the file is not touched and the answer is a 409. A second proposal for the same note marks the first `replaced`. An edit keeps the note's `msg:` tag and gives it a new id (the id is a hash of agent, scope, project, topic and text). Text is at most 300 characters. No tool adds notes or changes a topic's description or `load: always`, the `legacy` topic and the human's Claude Code notes cannot be changed, and the gate denies these tools to every agent (`human_manages_memory/1`). Trusted relays ([ADR 0146](../decisions/0146-trusted-relayed-answers.md)) and `decide_approval` do not apply: only the page token or the CLI confirms. The page shows proposals when the Memory view loads; there is no live notice.

## The human's Claude Code notes

Claude Code keeps its own notes per repo in `~/.claude/projects/<repo>/memory/` (`$CLAUDE_CONFIG_DIR` instead of `~/.claude` when set): a `MEMORY.md` index and one note file each ([ADR 0151](../decisions/0151-claude-memory-bridge.md)). The server reads them and never writes them.

```
pnpm cli memory --projects             # every agent's notes by project, Claude notes beside them
pnpm cli memory --claude [<path>]      # one repo's Claude notes (default: the current directory)
pnpm cli memory --claude --json        # the same view GET /api/memory/claude?path=<repo> returns
```

`GET /api/memory` returns the first view: role topics per agent and, per project, each agent's topics next to the Claude notes of that repo. Projects are grouped by the path in each project folder's `.path`; a folder without one is listed on its own with `path: null`, and a project with no agent topics and no Claude notes is left out. A note with broken frontmatter is still listed, with its file name as name.

An agent sees the notes only with `claude_memory: read` in its `agent.md` (no agent has it yet; `lead` and `architect` are the ones to give it, never a native agent, whose prompts go to outside models). On a turn with a project, its `## Memory` block then has a **Claude notes** section with one line per note (at most 20), and it reads one with `recall(scope: "claude", topic: "<file>")`. The gate sees `recall(claude)` and allows it only for such an agent; `remember` and `forget` refuse the scope. The notes are private: anyone with the server token can read them through the API and CLI.

## Moving notes out of worktree folders

Notes saved before worktrees counted as their repo sit in folders of their own. **No prompt shows them until you move them.**

1. Stop the server. The command takes no lock.
2. In the server checkout, run the dry run and read it.
3. Run the command, then start the server.

```
pnpm cli memory move-worktrees --dry-run                   # print what would move
pnpm cli memory move-worktrees                             # back up, then move
pnpm cli memory move-worktrees --agent builder             # one agent's folders
pnpm cli memory move-worktrees --skip builder/my-worktree  # hold a folder back
pnpm cli memory move-worktrees --only my-worktree          # move only this one
```

`--only` and `--skip` repeat, and take an agent, a folder name, `agent/folder` or a worktree path (as written in `.path`). A name that matches nothing stops the command before it writes. `--memory <dir>` picks another notes folder. A folder you hold back stays out of every prompt until you move it, since turns in that worktree now read the repo's folder.

**What moves.** Each project folder whose `.path` is a linked worktree goes into the same agent's folder for the repo. A worktree that is gone counts when its path is `<repo>/.claude/worktrees/<name>` or `<repo>/data/worktrees/<name>` and `<repo>` is a git repo. Folders without a `.path` are left alone.

**Check the removed worktrees.** A source marked `worktree gone, repo taken from its path` got its repo from the path alone. The server keeps the task worktrees of every repo in its own `data/worktrees`, so a removed worktree of another repo there is credited to the server's repo. Check these in the dry run and hold the wrong ones back with `--skip`.

**How topics merge.**

- Topics of the same name become one. The same line is written once.
- One text with two different `msg:` tags is kept twice, so `forget` refuses that text. Edit the topic file to drop one.
- When descriptions differ, the repo's is kept and the others are printed.
- Past 30 notes, the rest go to `<name>-2`, then `-3`. The repo's own notes stay where they are.
- An agent over 40 topics is reported (`OVER 40`) and nothing is cut.

**What is left alone.** The output says why for each `skipped` folder: you held it back or did not pick it, its path is missing and names no git repo, its repo is an eval trial's (which keeps no project memory), its path is an eval trial's (which changes no project notes), its folder is still at a worktrees path but is no longer a git worktree (its `.git` is gone or pruned, or only build output is left), it is a second folder of a repo and so is not read, or it (or a topic file of the repo's that would be rewritten) holds something a rewrite would drop. That means a line that is not a note, unknown frontmatter, or a file that is not a topic.

**Backup.** Before writing, the source folders and the repo's folders are copied to `<memory dir>.backup-<timestamp>` (for example `data/memory.backup-…`), and the command prints the path. A source folder is removed only after its notes read back; otherwise it is marked `kept`. Sources are also `kept`, with nothing written, when the repo's folder or its topics changed after the run read them; run the command again.

**Which folder is the repo's.** A project folder is found by its `.path`: the plain folder (`my-app`) when that names the repo, else another folder of the agent that does (`my-app-3f9a1c`). So a repo keeps its folder, suffix included, when the plain name becomes free; no folder is renamed, and the dry run names the folder the run writes to. If two folders name one repo, such as after a run that was cut short, only the first is read and the other is listed as skipped. Move its notes by hand.

**Waiting changes.** A moved note has a new id, so a proposed change that waits on it becomes `stale` when you confirm it. Propose it again.

## Moving the old MEMORY.md

Before this change notes lived in `agentbus/agents/<id>/memory/MEMORY.md`. While that file exists, it shows as the read-only role topic `legacy`. To sort it into scopes:

```
pnpm cli memory import --dry-run     # print what would move
pnpm cli memory import               # move it, then delete the old file
pnpm cli memory import --agent builder
```

Lines that start with a repo name (`my-app: ...`, `In my-app, ...`) go to that project's `imported` topic; the rest go to the role topic `imported`. Every non-empty line moves, headings and prose included, with its bullet dropped; duplicates are kept. If fewer lines are written than read, the import stops and keeps the old file. Repo names come from task workspaces and agents' workspaces; a name used by two repos stays in role memory. Read the `imported` topics afterwards and split them into real topics with `remember` and `forget`, or by editing the files.

**After deploying this change, run `pnpm cli memory import` in the server checkout.** That is where the live notes are.
