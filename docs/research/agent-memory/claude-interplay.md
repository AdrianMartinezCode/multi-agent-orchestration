# Agent memory and Claude Code's own memory

Date: 2026-12-17. Follow-up to [ADR 0125](../../decisions/0125-scoped-agent-memory.md): does scoped memory work, do agents write and use notes, and how does it meet Claude Code's built-in memory?

## How it works today

- Notes live in `data/memory/<agent>/role/*.md` and `data/memory/<agent>/projects/<key>/*.md` in the server checkout.
- For a Claude agent, `claudeSystemPrompt` puts the `## Memory` block (from `withTurnContext`) into `--append-system-prompt` on a new session. On a resumed session, a changed prompt (any `remember` changes it) is sent again at the top of the next message.
- The block is an index. Only `load: always` topics are inlined. Others are read with `mcp__agentbus__recall`.
- `claude` runs with `--setting-sources ""`, so no `CLAUDE.md` and no user settings are loaded. The env filter drops every `CLAUDE*` variable except `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR`.

## Hypotheses and what the tests showed

| # | Hypothesis | Test | Result |
| --- | --- | --- | --- |
| H1 | Claude agents also get Claude Code's built-in auto memory, which competes with ours | `claude -p --setting-sources ""` (2.1.345) in a scratch repo, asked to quote its system prompt | **True.** The prompt has a `# Memory` section: "You have a persistent file-based memory at `~/.claude/projects/<encoded cwd>/memory/` … write to it directly with the Write tool". Our `## Memory` section is next to it. Two memory systems, two instructions. |
| H1b | It can be turned off per turn | same probe with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, then with `--settings '{"autoMemoryEnabled":false}'` | **True**, both remove the section. `claudeSettings` and `claudeEnv` set neither today (checked with a throwaway Vitest). |
| H1c | Agents wrote to Claude's memory | `find ~/.claude/projects/*data-worktrees*/memory -type f` (676 agent worktree folders) and the audit log | **False.** 0 files. A write there is outside the worktree, so `edit_in_workspace` would deny it, and the folder is per task worktree, so it would be lost anyway. Cost: tokens and mixed signals, not data. |
| H1d | Agents read the human's own Claude memory | audit rows with `.claude/projects/` | **True, once.** On 2026-12-14 `builder` listed and read `~/.claude/projects/-home-amart-multi-agent-orquestration/memory/` (the human's notes for this repo). `read_only_tool/1` allows any path. |
| H2 | Our notes reach the Claude prompt | Vitest: real memory folder + `withTurnContext` + `claudeSystemPrompt` | **True.** The index and `always` notes are in the system prompt. Other notes appear only as topic names. |
| H3 | Agents rarely write notes | audit: `remember` calls by agent | **True.** 22 `remember` in 1242 turns: researcher 13, builder 5, ux-evaluator 2, reviewer 1, data-generator 1. `lead` (494 turns), `ops`, `architect`, `planner`, `ui-lead` wrote none. Of 17 topic files, 9 are `imported` from the old MEMORY.md. |
| H3b | It is the prompts | `grep remember agents/*/agent.md` | 16 prompts say "use remember **only** for a lasting lesson …" (a brake, not a trigger). `lead`, `planner`, `verifier` never mention it. The researcher, the only one with an explicit "add one short lesson to your memory" finish step, wrote 13 of 22. |
| H4 | Notes are used when they exist | audit: `recall` calls | **Mostly.** 10 `recall` calls, all by agents that had notes. The ux-evaluator recalled `serving-the-page` before working in text-to-audio and followed it. No topic is `load: always`, so nothing is inlined. A note is read only when the agent decides to recall it. |

## Claude Code memory on disk

- Per project: `<config>/projects/<encoded path>/memory/MEMORY.md` (one `- [Title](file.md) — hook` line per note) plus one file per note with frontmatter `name`, `description`, `metadata.type` (`user | feedback | project | reference`).
- `<config>` is `CLAUDE_CONFIG_DIR` or `~/.claude`. The encoded path replaces every non-alphanumeric character of the absolute path with `-` (`/home/amart/my.app` becomes `-home-amart-my-app`).
- WSL sessions use `~/.claude`. Windows desktop sessions use `/mnt/c/Users/<user>/.claude/projects/` with names like `C--Users-…` and `--wsl-localhost-Ubuntu-home-…`.
- Today 5 human projects have notes (this repo 9, apis-monorepo 8, audio-to-cloud 6, tavern-books 3, text-to-audio 2).

## Plan

One ADR per epic (numbers taken 2026-12-17 from origin/main, last was 0148).

1. **E1, one memory for Claude agents** (team `dev`, ADR 0149). Turn off Claude's auto memory in both Claude runners (`autoMemoryEnabled: false` in `claudeSettings` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` in `claudeEnv`; the SDK runner the same). Say in the Workspace block that agentbus memory is the agent's only memory. Deny agents reading `<config>/projects/*/memory/` directly. The human's notes reach agents only through E3.
2. **E2, agents write and use notes** (team `dev`, ADR 0150). Replace "only for a lasting lesson" with a concrete finish step in every prompt (the researcher's pattern), listing the triggers: a denied command and what worked instead, a repo command or path found the hard way, a correction from the caller or reviewer, a failed approach. Add it to `lead`, `planner`, `verifier`. In `GUIDANCE`, say when to remember and to `recall` a listed topic that matches the task before starting. Measure from the audit before and after.
3. **E3, Claude Code memory bridge, read-only** (team `dev`, ADR 0151). A feature module reads the human's Claude memory for a repo path (config dir, path encoding above, `MEMORY.md` + note files). `GET /api/memory` returns every project, with each agent's project notes, each agent's role notes and the Claude notes for that project. `pnpm cli memory --claude`. Opt-in per agent (`claude_memory: read` in `agent.md`, default off): the turn's prompt lists the human's Claude notes for its project as read-only topics, read with `recall(scope: "claude", topic)`, gated as `recall(claude)`. Agents never write Claude memory.
4. **E4, Memory on the page** (team `ui`, ADR 0152). A Memory view: by project (each agent's notes for it, plus the human's Claude Code notes, marked read-only), by agent (role notes, then projects), counts and dates, filter by text. Built on E3's `GET /api/memory`.
