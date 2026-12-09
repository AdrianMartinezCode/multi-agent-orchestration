# Soul and user: splitting who an agent is from who it works for

Desk research, 2026-12-09. Status: built as [ADR 0097](../../decisions/0097-user-and-soul-files.md), with two changes from the proposal below: `user/USER.md` is git-ignored (the repo is public), and there is no gate rule (edits already stay in worktrees). The question: OpenClaw splits an agent's prompt into `SOUL.md` (who the agent is) and `USER.md` (who it serves), next to `AGENTS.md` (how it works) and `MEMORY.md` (what it learned). Should our `agent.md` be split the same way, and how is such a split usually put into the prompt?

OpenClaw facts below were read in its source, at main commit `1348a4e` of <https://github.com/openclaw/openclaw> (docs pages: `docs/X.md` is <https://docs.openclaw.ai/X>). Lines marked *inferred* were not checked in source.

## What we do today

Every agent's prompt is built from its folder on every load ([context.ts](../../../src/context.ts), [args.ts](../../../src/claude/args.ts)):

| Order | Part | Source | Edited by |
|---|---|---|---|
| 1 | Role, procedure, tone, output format | `agent.md` body | human |
| 2 | `## Runtime`: id, who it can message, tool conventions | generated | – |
| 3 | Team block | `teams/<id>/team.md` ([ADR 0096](../../decisions/0096-teams.md)) | human |
| 4 | `## Memory` | `memory/MEMORY.md`, appended by `remember` | agent |
| 5 | `## Context` | `agent.ts` `context(turn)` hook ([ADR 0084](../../decisions/0084-agent-code-hooks-runner.md)) | code |
| 6 | `## Workspace` (Claude agents only) | generated | – |

Findings:

- **Nothing describes the human.** Prompts say "the human" generically. Preferences the human repeats (language, commit style, how much to ask, "never push to main") live nowhere an agent can read, so they are either copied into several `agent.md` bodies or lost.
- **Claude agents load no `CLAUDE.md` at all.** Both runners pass empty setting sources (`--setting-sources ""`, `settingSources: []`), so neither `~/.claude/CLAUDE.md` (the human's own preferences) nor the workspace repo's `CLAUDE.md` reaches them. That is deliberate isolation, but it also means the user profile the human already wrote for Claude Code is invisible to our agents.
- **Persona is mixed into the role.** `agent.md` bodies are almost all procedure ("1. Spec. 2. Approval…"); voice lines ("You do not read or write code yourself") sit among the steps. For task workers this is fine: the persona is the role.
- **Edits apply on the next turn, for both runners.** Native agents rebuild the prompt on every call. A resumed Claude session keeps its first system prompt, so when the prompt's hash changes the runner sends the new one in the turn's message, marked as replacing the old ([ADR 0029](../../decisions/0029-resumed-session-prompt-updates.md)). Any new file in the prompt gets this for free.

## How OpenClaw does it

### The files

Six "bootstrap" files, in this prompt order (`WORKSPACE_BOOTSTRAP_FILENAMES` in `src/agents/workspace-bootstrap-policy.ts`):

| File | Holds | Written by | Template (`docs/reference/templates/`) |
|---|---|---|---|
| `AGENTS.md` | Operating rules: red lines, memory habits, tool notes | onboarding, then human | "Your Workspace"; "Red Lines": don't share private data, confirm destructive or outbound actions |
| `SOUL.md` | Persona, tone, stance, boundaries | onboarding, **then the agent** | "Who You Are"; "Be genuinely helpful, not performatively helpful… Have opinions." Ends: "This file is yours to evolve. If you change it, tell the user." |
| `IDENTITY.md` | Name, creature, vibe, emoji, avatar as `- Label: value` lines | the agent, during bootstrap | "Who Am I?" |
| `USER.md` | The human, as directives | human or agent | "one directive per line, each starting with `Always`, `Never`, or `Prefer`. Keep only current directives: replace a changed one in place, and keep history in `memory/`. This file loads every session with a 4,000-character budget." |
| `BOOTSTRAP.md` | First-run ritual: pick a name and vibe, write IDENTITY and SOUL | template, new workspaces only | Ends: "delete this file without mentioning it." |
| `MEMORY.md` | Curated durable facts and decisions | the agent | Daily logs in `memory/YYYY-MM-DD.md` are not injected; read with `memory_search` |

`TOOLS.md` and `HEARTBEAT.md` were retired in 2026 (tool notes moved into `AGENTS.md`; `openclaw doctor --fix` merges them). Many blog posts still describe them.

`docs/concepts/soul.md` states the split: "Keep AGENTS.md for operating rules; keep SOUL.md for voice, stance, and style."

### How they are injected

From `src/agents/system-prompt-context-files.ts` and `src/agents/workspace.ts`:

- **One section, fixed order.** `# Project Context`, then one guidance line per present file, then each file as `## <path>` with its content. The guidance lines set precedence:
  - "SOUL.md: persona/tone. Follow it unless higher-priority instructions override."
  - "USER.md: durable user preferences and profile directives; follow unless higher-priority instructions override."
  - "MEMORY.md: durable non-profile facts and decisions; use when relevant unless higher-priority instructions override."
- **Caps.** 20,000 characters per file, 60,000 in all, plus USER.md's own 4,000. Truncation keeps head and tail, with `[...truncated, read <file> for full content...]` and one warning line in the prompt.
- **Filtered by session.** Subagents get only `AGENTS.md` (`SUBAGENT_BOOTSTRAP_ALLOWLIST`). Cron gets AGENTS, SOUL, IDENTITY, USER. Group, channel, cron and subagent sessions never get `MEMORY.md`. USER.md is *not* filtered from groups.
- **Cache-friendly.** The section sits in the cached prompt prefix; the date and time travel in a separate message so the prefix stays byte-identical (`docs/concepts/system-prompt.md`). USER.md is re-read every turn, so edits apply mid-session.
- **Several humans.** `sharedUserDir` lets agents share one USER.md. A gateway with several people adds a per-person `users/<profile-id>/USER.md`, written only through a `personal_instructions` tool whose target is always the authenticated requester, never a profile id the model names (`docs/concepts/user-model.md`).

### Risks it accepts

The agent may rewrite its own SOUL.md and the workspace is "the default cwd, not a hard sandbox". *Inferred*: a prompt injection read from a web page or email could write lasting instructions into SOUL.md or AGENTS.md. The only guards found are the template's "tell the user", MEMORY.md kept out of shared chats, and per-person writes bound to the authenticated caller.

## The same split elsewhere

- **Letta / MemGPT** (<https://docs.letta.com/guides/agents/memory-blocks>): core memory blocks `persona` and `human`, put at the top of the prompt as `<memory_blocks><persona>…<value>…</value></persona><human>…</human></memory_blocks>`, each with a description, a character `limit` and optional `read_only`. The agent edits them only through tools (`memory_replace`, exact match, fails on more than one match; `memory_insert`; `memory_rethink`), so limits are enforced, unlike OpenClaw's free file writes.
- **Claude Code** (*inferred*): `~/.claude/CLAUDE.md` is user scope (USER), the repo's `CLAUDE.md` is project scope (AGENTS); persona comes from output styles.
- **ChatGPT custom instructions** (*inferred*): "What would you like ChatGPT to know about you?" (USER) and "How would you like ChatGPT to respond?" (SOUL), each about 1,500 characters, with saved memories separate (MEMORY).
- **soul.md** (<https://github.com/aaronjmars/soul.md>): SOUL.md, STYLE.md, MEMORY.md and examples, but it models the *human's* own voice for an agent to imitate, not the agent's.

Across all four the split is the same: **persona** (how I sound), **user** (who I serve, what they always or never want), **rules** (how I work), **memory** (what I learned). They differ in who may write each part, and in whether writes go through files or tools.

## Practices worth taking

1. **Split by owner and lifetime, not by topic.** Rules change with the code, the user profile with the human, memory every turn. A file per owner makes edits, review and gate rules simple.
2. **One user file, shared.** There is one human. Copying preferences into thirteen agents is what the split exists to stop.
3. **Directives, not biography.** `Always / Never / Prefer` lines, current only, with a cap. Models follow short imperative lines better than prose, and a cap stops the file growing into a second memory.
4. **State the precedence in the prompt.** The persona and the user file give way to the agent's rules and the gate. The gate already enforces this for actions; the guidance line covers tone and choices.
5. **Stable parts first, changing parts last.** Persona, user and rules before memory and per-turn context, for prompt caching.
6. **Agent writes go through a tool, and the human sees them.** Not free file edits: a Letta-style tool that the gate can rule on and the page can show.
7. **Filter by caller.** Subagents get rules only; outside callers' threads should not see private user facts.

## Proposal for this repo

Keep `agent.md` as is (frontmatter plus the role; it already is the `AGENTS.md`). Add:

| File | Scope | Holds | Written by | Injected |
|---|---|---|---|---|
| `user/USER.md` (repo root, beside `agents/` and `teams/`) | every agent | the human's directives: `Always`, `Never`, `Prefer` | human; agents only by proposing through `ask_human` | every agent, every turn, after the role; capped at 4,000 characters |
| `agents/<id>/SOUL.md` | one agent | voice and stance, if the agent needs one beyond its role | human; read-only to the agent | after the role, before USER |

Prompt order becomes: role (`agent.md`), soul, user, runtime, team, memory, context, workspace. Each new part gets a guidance line like OpenClaw's ("follow unless your role or the gate says otherwise").

Choices behind it:

- **USER first, SOUL optional.** Our agents are task workers; their persona is their role, and the MAST paper credits clear *role* specs, not personality ([agent-definition research](../agent-definition/README.md)). The gain is in USER: one place for the human's preferences, read by every agent including Claude ones that now see no `CLAUDE.md`. SOUL is worth it for agents that talk to the human directly (`ops`, `lead`, `researcher` reports), not for `builder`.
- **Agents never write USER.md or SOUL.md directly.** Both shape every later turn, so a poisoned write (a tainted thread, [ADR 0038](../../decisions/0038-outside-events.md)) would persist. An agent that learns a preference proposes the line with `ask_human`; the human's yes writes it. File writes to both paths are denied by the gate. This drops OpenClaw's "yours to evolve" on purpose.
- **Not for subagents or outside threads.** Subagents keep only their own prompt, as now. Whether `external:*` task threads see USER.md is an open question; today it holds only the human's own preferences, so likely yes.
- **No IDENTITY.md or BOOTSTRAP.md.** Our agents are named by their folder and created by the human with the `add-agent` skill, not hatched in a first chat.
- **Claude sessions.** Nothing new: a changed USER.md or SOUL.md changes the prompt hash, and ADR 0029 sends the new prompt on the next turn. A shared USER.md edit makes every agent's next turn carry a prompt copy once.

Not proposed: importing `~/.claude/CLAUDE.md` into agents. It mixes the human's preferences with instructions meant for an interactive Claude Code session, and reading a file outside the repo breaks the agents' isolation. The human can copy the lines that apply.

## Open questions

1. One `user/USER.md`, or per-caller profiles (`external:<name>` callers are the same human today)?
2. Should `SOUL.md` exist at all, or should voice stay a section of `agent.md`?
3. Should the page show and edit USER.md (beside the agent details panel)?

If the proposal is taken: an ADR, a loader change in `src/agent.ts` and `src/context.ts`, a gate rule denying writes to both files, `test/agents-folder.test.ts` covering `SOUL.md`, and the [adding-an-agent guide](../../guides/adding-an-agent.md) updated.
