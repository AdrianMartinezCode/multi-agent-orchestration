# 0149. One memory for Claude agents

- Status: accepted
- Date: 2026-12-17

## Context

The evidence is in [the findings](../research/agent-memory/claude-interplay.md) (tests run 2026-12-17 with Claude Code 2.1.345).

- **H1.** A Claude agent's system prompt also holds Claude Code's own `# Memory` section: a persistent file-based memory at `~/.claude/projects/<encoded cwd>/memory/`, written with the Write tool. It sits next to our `## Memory` block ([ADR 0125](0125-scoped-agent-memory.md)): two memory systems, two instructions. `claudeSettings` set no `autoMemoryEnabled` and `claudeEnv` dropped every `CLAUDE*` variable but two, so nothing turned it off. Both `autoMemoryEnabled: false` in `--settings` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` remove the section (H1b).
- **H1c.** No agent wrote there: 0 files in 676 agent worktree folders. A write outside the worktree is denied by `edit_in_workspace/2`, and the folder is per task worktree. The cost was tokens and mixed signals, not data.
- **H1d.** An agent read the human's notes once: on 2026-12-14 `builder` listed and read `~/.claude/projects/-home-amart-multi-agent-orquestration/memory/`. `read_only_tool/1` allows any path.

## Decision

- **Auto memory off in both runners.** `claudeSettings` (`--settings`) adds `autoMemoryEnabled: false` and the SDK runner's `settings` option does the same. `claudeEnv` adds `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` after its filter, as it does for background tasks ([ADR 0080](0080-foreground-subagents.md)). The SDK runner takes its environment from `claudeEnv`, so one edit covers both runners; the installed Agent SDK's `Settings` type has `autoMemoryEnabled`, so the SDK option needs no cast.
- **One line in the Workspace block** of `claudeSystemPrompt`, after the messaging tools: the agentbus notes in the Memory section are the agent's only memory; it never writes memory files and does not read `~/.claude/projects/*/memory/`, the human's private notes.
- **A new invariant core deny, `claude_memory_path/1`**, next to `secret_path/1` in `rules/features/tools.pl`, with `rule_strength('claude_memory_path/1', deny, invariant)` in `rules/core/gate.pl`. The facts carry no config dir, so it matches text:
  - `claude_memory_text/1`: a path, or one word of a Bash command, that has `.claude/projects/` and a `memory…` folder after it. That covers `~/.claude/…`, `/home/u/.claude/…` and `/mnt/c/Users/u/.claude/…`. An encoded project name uses `-`, so `-home-u-memory-app` is not a memory folder. A Bash command is not normalised like a read path, so the rule works on `shell_words/2` of it (quotes and backslashes removed) and collapses `//` and `/./` in each word. After `.claude/` a shell glob character (`* ? [ {`) or `$` in the next folder or a later one counts as naming memory, and so does `..`: `.claude/projects/*/memor?/`, `.claude/*/*/memory`, `.claude/projects/x/"memory"` and `.claude/skills/../projects/x/memory` are denied, `ls ~/.claude/projects` and `ls ~/.claude/skills/*` are not. This closes `git diff --no-index /dev/null ~/.claude//projects/x/memory/MEMORY.md`, which the `git diff` prefix would allow.
  - Read, LS, NotebookRead and an absolute Glob pattern are denied when their path matches. Grep and Glob are also denied when the path is `.claude` itself or contains `/.claude/projects`, and not `/tool-results`, since a search rooted there reaches `memory/` through its `glob` or `pattern` argument. Other `.claude` folders (`skills`, `plugins`, a repo's own `.claude/`, `.claude-foo`) stay searchable.
  - Bash is denied when a word of the command matches, whatever its prefix list allows.
  - A session's `tool-results/` folder stays readable. It was already allowed (`read_only_tool/1`); the golden now pins it.
- **Known gaps, accepted for this change:**
  - A custom `CLAUDE_CONFIG_DIR` whose path has no `.claude` is not covered. This machine uses `~/.claude`. Part 2 (the Claude memory bridge) injects the config dir into the rules, so a config-dir fact can close it then.
  - A Grep rooted above `.claude` (path `/home/u` with a `**/memory/*.md` glob) still reaches the notes. Closing it means a search scope for every agent, as `uses(search_scope)` does for ML agents ([ADR 0087](0087-ml-agent-roster.md)): a wider gate change than this one. Left for the human to decide as a follow-up.
  - A glob or `$` inside `.claude` itself (`~/.cl*ude/projects/x/memory`, `~/.claud$X/…`) is not covered, and neither is a path split across words (`git -C ~/.claude/projects/x diff --no-index /dev/null memory/MEMORY.md`; `git -C` is not an allowed prefix, so only an agent with a prefix that takes a directory argument could try it).
  - `ls -R ~/.claude/projects` lists memory file names, not their contents.
  - Any session's `tool-results/` is readable, not only the agent's own. Left as it is.

## Consequences

- An agent sees one memory system and cannot read the human's own Claude Code notes by the direct routes. The human's notes will reach agents only through a read-only tool (part 2, ADR 0151, not yet written).
- Rejected: a `rules/lib` library that teams opt into, which would miss agents in teams that do not and leave a team able to drop it; a `default` strength, which would let a team `rule/4` reopen the human's notes; a config-dir fact now, which needs the runner to pass its environment into the rules for a path this machine does not use.
- The gate changes only by one deny. The golden gains the new rows and the inventory one entry.
- Extends [0094](0094-claude-push-deny-and-token-reads.md) (secret paths) and [0148](0148-layered-rule-strengths.md) (strengths), and builds on [0125](0125-scoped-agent-memory.md).
