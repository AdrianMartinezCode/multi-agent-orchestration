# Agent definition and packaging ecosystem (desk research, 2026-12-08)

Legend: **[read]** = page fetched and read directly; **[snippet]** = from search results / secondary write-ups, not verified at source.

## 1. Claude Code: subagents, plugins, skills, agent teams

### Subagent file format — https://code.claude.com/docs/en/sub-agents [read]
- Markdown + YAML frontmatter, body = system prompt. Only `name` and `description` required. Field names are **camelCase**, unknown fields **silently ignored** (`claude --debug` logs "does not recognize or apply", v2.1.296+).
- Current fields: `name` (≤256 chars, no `:`, not starting `-`; filename need not match), `description`, `tools` (allowlist; string or YAML list), `disallowedTools` (applied first; `Bash(git push *)` removes the whole tool), `model` (`sonnet|opus|haiku|fable|<full id>|inherit`), `permissionMode` (`default|acceptEdits|auto|dontAsk|bypassPermissions|plan|manual`), `maxTurns` (at limit output is marked partial; resumable), `autoCompactWindow` (≥100000), `skills` (preload full content, ≤32; doesn't restrict invocation), `mcpServers` (names or inline `{name: config}`), `hooks` (`PreToolUse`/`PostToolUse`/`Stop`, scoped to the agent), `memory` (`user|project|local`), `background`, `omitClaudeMd`, `effort` (`low..max`), `isolation: worktree`, `color` (8 names), `initialPrompt` (only when run as main agent via `--agent`), `experimental.cacheTtl`.
- `memory:` dirs: user `~/.claude/agent-memory/<name>/`, project `.claude/agent-memory/<name>/` (recommended), local `.claude/agent-memory-local/<name>/`. First 200 lines / 25KB of `MEMORY.md` go into the system prompt; Read/Write/Edit added automatically.
- Precedence: managed > `--agents` CLI JSON > `.claude/agents/` (walks up, recursive, subfolders don't affect identity) > `~/.claude/agents/` > plugin `agents/`. Hot-reloaded within seconds (not for `--add-dir` dirs or brand-new dirs).
- Plugin subagents: `hooks`, `mcpServers`, `permissionMode` **ignored** for security; names scoped `plugin:agent`, subfolders add segments.
- Delegation: Claude picks by `description`. Docs: "say what it does and when to use it", "use proactively" encourages auto-delegation; keep short — warning when combined custom descriptions > ~15,000 tokens. Detail belongs in the body.
- Built-ins: Explore, Plan, general-purpose, claude, statusline-setup, claude-code-guide, web-fetch. Forks (`subagent_type: "fork"`) inherit full context and share prompt cache; on by default since v2.1.302.
- Best-practice box: "focused subagents", "descriptions that single out one subagent", "limit tool access", "check into version control". Examples (code-reviewer, debugger, data-scientist, db-reader) all end with an explicit output shape (e.g. "Critical / Warnings / Suggestions"). The db-reader example uses a `PreToolUse` hook as backstop because `tools` can't express "read-only Bash".
- Model order: per-call `model` > frontmatter > `CLAUDE_CODE_SUBAGENT_MODEL` > parent.

### Plugin manifest — https://code.claude.com/docs/en/plugins-reference [read]
- `.claude-plugin/plugin.json` is **optional**; only `name` required (kebab-case; `claude-`/`anthropic-` prefixes reserved). Everything else at plugin root.
- Default layout: `skills/<name>/SKILL.md`, `commands/*.md` (legacy; "prefer skills/"), `agents/*.md`, `hooks/hooks.json`, `.mcp.json`, `.lsp.json`, `output-styles/`, `workflows/*.js`, `themes/`, `monitors/monitors.json`, `bin/` (on Bash PATH).
- Manifest fields: `displayName, version, description, author, homepage, repository, license, keywords, metadata, defaultEnabled, engines{claude-code}, dependencies, network{hosts}, userConfig, channels, skills, commands, agents, hooks, mcpServers, lspServers, outputStyles, workflows, experimental{themes,monitors,evals}`. Unknown top-level keys stripped with a warning.
- `agents`/`commands` keys **replace** default scan; `skills` **adds**; hooks/mcp/lsp **merge**.
- Vars: `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` (persistent), `${CLAUDE_PROJECT_DIR}`; `${user_config.KEY}` substituted in MCP/LSP config, exec-form hook args and agent/skill bodies.
- `claude plugin validate [--strict]` is the authoritative checker. A plugin-root `CLAUDE.md` is NOT loaded (use a skill).
- Marketplace entries can act as the manifest; `strict` controls merging.

### Skills — https://code.claude.com/docs/en/skills [read]
- Claude Code skills "follow the Agent Skills open standard" plus extensions: `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context: fork` + `agent: <subagent type>`, `background`, `hooks`, `paths` (globs that activate), `shell`, `metadata`, `license`, `compatibility`.
- Portability: claude.ai uploads / Skills API accept only `name, description, license, compatibility, metadata, allowed-tools`; any other key is a **hard error** there.
- `description`+`when_to_use` truncated at **1,536 chars** in the listing; SKILL.md < 500 lines; supporting files loaded on demand.
- Two-way link with subagents: skill with `context: fork` runs inside an agent type; subagent with `skills:` preloads skills.

### Agent teams — https://code.claude.com/docs/en/agent-teams [read]
- Experimental (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`). Lead + teammates (separate sessions), shared task list (pending/in progress/completed, dependencies, file-locked claiming), per-agent mailbox JSON at `~/.claude/teams/<team>/inboxes/<agent>.json`.
- Teammate roles reuse **subagent definitions**: applies `tools`, `model`, `disallowedTools`, `effort`; body appended (in-process) or replaces system prompt (split pane); `skills` NOT applied.
- Not available in `-p`/Agent SDK sessions. No nested teams; one team per session. Hooks `TeammateIdle`, `TaskCreated`, `TaskCompleted`.
- Guidance: 3–5 teammates, 5–6 tasks each; avoid two agents editing the same file.

## 2. Claude Agent SDK (what a `query()` server can reuse)

### Subagents in the SDK — https://code.claude.com/docs/en/agent-sdk/subagents [read]; TS reference https://code.claude.com/docs/en/agent-sdk/typescript [read, partial]
- `AgentDefinition` = `{ description, prompt, tools?, disallowedTools?, model?, mcpServers?, skills?, initialPrompt?, maxTurns?, autoCompactWindow?, background?, omitClaudeMd?, memory?, effort?, permissionMode? }` — essentially the .md frontmatter with body → `prompt`. **Not in AgentDefinition**: `hooks`, `isolation`, `color` (use query-level `hooks`/callbacks instead).
- Programmatic `agents` override same-named filesystem agents. Filesystem `.claude/agents/` loaded only via `settingSources` including `project`/`user`; `additionalDirectories` also loads their `.claude/agents|skills`.
- `agent: "<name>"` option runs a defined agent as the main thread.
- Stream: subagent calls are `tool_use` with name `Agent` (older: `Task`; match both); inner messages carry `parent_tool_use_id` and (TS ≥0.3.292) `agent_id` = task_id of task events. Resume via `resume: sessionId` + `agentId` from tool result.
- Limits: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` (default 3), `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (≥20), `maxBudgetUsd` (covers subagents; `error_max_budget_usd`). TS `env` replaces process env — spread `process.env`.
- Opus 5 delegates more readily; with a custom `systemPrompt` there is no built-in "don't spawn unless asked" line — add your own.
- `Agent(fork)` deny rule disables forks.

### Skills in the SDK — https://code.claude.com/docs/en/agent-sdk/skills [read]
- No programmatic skill API: skills are files, discovered via `settingSources` (`user`, `project`) or the `plugins` option (local plugin paths). `skills: string[] | "all" | []` allowlists what the main agent may invoke (exact names, `plugin:skill`); if `tools` passed, include `"Skill"`.
- `system/init` message lists `skills` and `slash_commands` — useful to verify loading.
- Options worth reusing: `systemPrompt` (`{type:'preset',preset:'claude_code',append}` or custom), `hooks` (callbacks), `canUseTool`, `maxTurns`, `effort`, `mcpServers`, `cwd`, `persistSession`, `plugins`.

## 3. Open standards

### Agent Skills — https://agentskills.io, /specification [read]; adoption [snippet]
- Folder with `SKILL.md`; optional `scripts/`, `references/`, `assets/`. Frontmatter: `name` (1–64, `[a-z0-9-]`, no leading/trailing/double hyphen, **must equal folder name**), `description` (≤1024), `license`, `compatibility` (≤500), `metadata` (string→string map, "for client-specific properties"), `allowed-tools` (experimental, space-separated).
- Progressive disclosure: ~100 tokens metadata, <5000 tokens body, resources on demand; refs one level deep. Validator: `skills-ref validate`.
- Originally Anthropic, opened Dec 2025 [snippet]. Adoption claims 16–30+ tools: Codex (`.agents/skills/` or `.codex/skills/`), GitHub Copilot (`.github/skills/`), Gemini CLI, Cursor (inconsistent), OpenCode, Vercel `skills` CLI [snippet — sources disagree on paths]. anthropics/skills repo (~206k stars) ships docx/pdf/pptx/xlsx + examples, installable as a plugin marketplace [read].
- Note: Agent Skills standardises **skills**, not **agents**. There is no cross-vendor agent-definition standard.

### AGENTS.md — https://agents.md [read]
- Plain markdown, no required fields; root file + nested files, closest wins; user prompt overrides. Stewarded by Agentic AI Foundation (Linux Foundation). "60k+ projects". Supported by Codex, Jules, Gemini CLI, Devin/Windsurf, Cursor, Copilot coding agent, Zed, Warp, VS Code, Amp, Aider, goose, opencode, Junie, etc. Claude Code reads CLAUDE.md (common pattern: symlink).
- It is per-**repo** instructions, not per-agent definition.

### A2A — https://a2a-protocol.org/latest/specification/ [read, partial]
- v1.0.0. AgentCard: `name, description, version, supportedInterfaces[{url,…}], capabilities, defaultInputModes, defaultOutputModes, skills` (required) + `provider, securitySchemes, securityRequirements, signatures, documentationUrl, iconUrl`. Served at `/.well-known/agent-card.json`.
- AgentSkill: `id, name, description, tags` (required), `examples, inputModes, outputModes, securityRequirements`.
- TaskState: SUBMITTED, WORKING, INPUT_REQUIRED, AUTH_REQUIRED, COMPLETED, FAILED, CANCELED, REJECTED.
- For a local single-host system: the card itself is not needed, but the **task state names** and the idea of `examples` + `tags` per capability are cheap to mirror (repo already uses `input-required`).

### Codex custom agents (for comparison) — https://learn.chatgpt.com/docs/agent-configuration/subagents [read]
- One TOML file per agent in `.codex/agents/` or `~/.codex/agents/`; required `name`, `description`, `developer_instructions`; optional `model`, `model_reasoning_effort`, feature toggles, `skills.config`. `sandbox_mode`, `approval_policy`, `mcp_servers` cannot be overridden per agent. Built-ins: default, worker, explorer. GA in v0.115.0 (Mar 2026) [snippet].
- Same shape as Claude's: name + description (routing) + instructions + model/effort + tool reduction.

### MCP as tool layer
- Everything above treats tools as harness built-ins + MCP servers (`mcpServers` in subagents, plugins `.mcp.json`, SDK `mcpServers`, Codex `mcp_servers`). Skills docs: refer to MCP tools by fully qualified name. Not re-researched in depth.

## 4. Curated collections and criticism

- **wshobson/agents** — https://github.com/wshobson/agents [read]: ~43k stars; 93 plugins, 199 agents, 185 skills, 103 commands; plugins group related agents+skills+commands (e.g. `python-development`: 3 agents, 16 skills); one Markdown source, adapters generate Codex/Cursor/OpenCode/Copilot/etc. formats; model aliases tiered (opus/sonnet/haiku/inherit).
- **VoltAgent/awesome-claude-code-subagents** — [read]: ~27k stars; 100–160+ agents in 10 categories, one plugin per category; frontmatter `name, description, tools, model`; body = role, checklists, "Communication Protocol", "Development Workflow". Tool sets by role: reviewers `Read, Grep, Glob`; researchers + `WebFetch, WebSearch`; writers `Read, Write, Edit, Bash, Glob, Grep`.
- **anthropics/claude-plugins-official** [read]: ~49k stars; `plugins/` (Anthropic) and `external_plugins/`; same layout. (Agent inventory not visible on README.)
- **Criticism** — dev.to "I built 100 subagents, 12 earn their context" [read]: value is **context isolation, not persona**; overlapping descriptions misroute; big rosters trigger less reliably; persona bloat; language-specialist agents redundant; reviewers with write tools violate least privilege; return summaries not full reports; "read-only + Bash" needs a PreToolUse hook. Keepers: code-reviewer, debugger, test-runner, security-auditor, architect-reviewer, Explore, perf, data, db-reader, docs-writer, incident-responder, orchestrator.
- Martin Fowler, "The Orchestrator's Tax" [read]: protect the orchestrator's context; split by **knowledge locality**, not by task, or agents re-pay orientation; waves of 2–4 agents; don't pull full transcripts; subagents don't inherit parent skills — point them at skill files.
- Anthropic blog "How and when to use subagents" [read]: delegate for research-heavy (10+ files), 3+ independent parts, fresh-eyes review, verification; descriptions = **trigger conditions** ("Reviews code for security issues before commits" beats "security expert"); "a handful of well-scoped agents"; don't delegate sequential or same-file work.

## 5. Writing descriptions and prompts for routing (synthesis of sources above)
- Description = router rule: **what + when**, third person, key nouns/trigger terms ("Use when…", "Use proactively after…"); no two descriptions should match the same task. Skills best practices (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices [read]): third person, specific keywords, avoid "helps with documents"; names noun/gerund kebab-case, no `claude`/`anthropic`.
- Keep descriptions short (budget warnings: 15k tokens for agents, 1,536 chars per skill); put procedure in the body.
- Body: "When invoked: 1…n" steps, constraints, and an **explicit output contract** (format, length, what to omit). Concise; assume the model is smart; one default rather than many options; examples of input/output where format matters.
- Least-privilege `tools`; hooks/gates for things allowlists can't express.
- Evaluation-first: 3 scenarios per skill/agent before elaborating prompts.

## Implications for this repo (agent folders: agent.md + memory/ + subagents/*.md)

**Adopt**
1. **Keep `agent.md` = YAML frontmatter + body prompt**; it is the de-facto shape everywhere (Claude subagents, Codex TOML equivalents, VoltAgent, wshobson). Treat `name` + `description` as the only required fields.
2. **Use Claude Code field names and spellings for overlapping concepts**: `tools`, `disallowedTools`, `model` (aliases + `inherit`), `effort`, `maxTurns`, `skills`, `mcpServers`, `memory`, `color`, `isolation`. camelCase, as Claude Code does. Then `subagents/*.md` and `agent.md` map 1:1 onto SDK `AgentDefinition` (body → `prompt`) with no translation table beyond our own fields. Today `agent.md` uses snake_case for our fields (`max_budget_usd`, `accepts_tasks_from`) — fine, but don't mix styles within the Claude-shared subset.
3. **Make `name` a lowercase kebab id equal to the folder name** (Agent Skills rule; Claude forbids `:`). `researcher/agent.md` has `name: Researcher` — move the display form to a `displayName`/title field if needed.
4. **Subagents stay pure Claude Code format** (already true) so they are loadable by both our SDK runner (`agents:` option) and a plain Claude Code session. Keep `hooks`/`isolation` out of them since `AgentDefinition` lacks those; gate in-process instead.
5. **Description style guide** in docs/guides/adding-an-agent.md: third person, "what + Use when …", ≤ ~300 chars, distinct triggers, no persona adjectives; body ends with an output contract. Add a test that flags overlapping/empty/too-long descriptions and non-kebab names.
6. **Skills: use Agent Skills layout** for any per-agent `skills/<name>/SKILL.md` (name = folder, ≤1024-char description, optional scripts/references/assets). Then the SDK can load them via `plugins`/`settingSources`, and other tools can read them. Only spec fields if they might go to claude.ai/API.
7. **Memory**: our `memory/MEMORY.md` matches Claude's `memory:` convention (MEMORY.md, first 200 lines/25KB). Mirror the cap; don't use Claude's own `memory: project` for server-run agents (it writes to `.claude/agent-memory/<name>/`, outside our folder) unless we point it there deliberately.
8. **Put our extensions in one place**: either a nested `orchestrator:` map (Claude ignores unknown keys silently; Agent Skills `metadata` is string-only so not suitable) or keep top-level snake_case keys. Nested map is cleaner for exporting to Claude Code / `claude plugin validate`.
9. **Task states**: keep names aligned with A2A (`submitted, working, input-required, completed, failed, canceled, rejected`) — free interoperability, no card needed.
10. **Optional export**: since a plugin needs only `agents/*.md` + `skills/` + `.mcp.json`, the existing `plugin/` dir could ship read-only copies of agent definitions; but plugin agents drop `hooks/mcpServers/permissionMode`, so they are not a runtime path for us.

**Skip / defer**
- A2A AgentCard / well-known endpoint (local system, single host; MCP task tools already serve outside callers).
- Big curated rosters (wshobson/VoltAgent-style 100+ role agents): evidence says routing degrades; keep few agents split by context isolation/knowledge locality.
- Agent teams as a runtime (experimental, interactive-only, not in SDK).
- `permissionMode` in our agents: our Prolog gate is the permission system; `bypassPermissions`/inheritance rules would confuse it.
- Per-vendor adapters (Codex TOML, Cursor rules) until a real need; the frontmatter is close enough that an adapter is a small script later.
- AGENTS.md per agent: it's repo-level; at most add a root AGENTS.md symlink to CLAUDE.md for other tools.
