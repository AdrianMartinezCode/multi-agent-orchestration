# 0181. `runner: antigravity-cli`, agents on Google's agy

- Status: accepted
- Date: 2026-12-24
- Amends: [0081](0081-runner-registry.md)

## Context

The human wants agents that run on Google's `agy` CLI (Antigravity) with the same worktree, gate, agentbus, task and page behaviour as a Claude agent. `agy` differs where it matters ([probe facts](../research/antigravity-cli/README.md), agy 1.6.4):

- A hook that crashes, times out or prints bad JSON fails open, and `agy` can silently never load it.
- It has no system prompt flag, reports no cost, and its stream steps carry no call id.
- Google permits headless use of the unmodified CLI from another harness, but not using its credentials elsewhere, using it as a raw model proxy, or pooling accounts.

The design is in the [spec](../plan/antigravity-cli/spec.md).

## Decision

- **A new runner kind on its own route, `antigravity`**, reached only by `runner: antigravity-cli`. It runs the signed-in `agy` binary, one headless turn per message, in the agent's worktree. It never reads or copies `agy` credentials, never passes `--dangerously-skip-permissions`, never changes the human's settings, and `agy` is never a model provider.
- **Every tool call passes the same gate** through a `PreToolUse` hook on `POST /gate/antigravity`. `agy` tools are mapped on the server to the Claude names the rules use; an unknown tool or argument is denied.
- **It fails closed.** The hook denies on any error. A preflight runs it before each turn. `agy` runs in its default mode with one allow rule, `mcp(bus_turn/*)`. A ledger checks that every tool step in the stream has an allow decision; if not, the turn is stopped, commits nothing and is not retried. The same happens when the run files change during the turn.
- **Nothing is added to the worktree.** `hooks.json` and `mcp_config.json` live in `data/antigravity/<worktree>/`, loaded with `--add-dir`. The file with the turn token has mode 0600 and is deleted at turn end. A worktree with its own `.agents` hooks, plugins or MCP config, or a global `~/.gemini/config/hooks.json`, refuses to start.
- **New rules for agy agents** (`rules/features/antigravity.pl`): `.env*`, `.gemini` and `.agents` are never read, edited or named, a command whose words the shell rewrites is denied, and searches start inside the worktree. `risky/1` covers agy agents as it does Claude ones.
- **New rules for every agent** (`secret_path/1`): the run files under `data/antigravity` are never read, edited or named. A command with `..` before `antigravity`, or with a glob or braces that could expand to `data/antigravity` (`*/*`, `{a,b}/{c,d}`), is denied.
- **Frontmatter it cannot honour is a load error**: `max_budget_usd`, `subagents`, `skills`, `capabilities`, `fallback_model`, `tags` and effort `none`. No cost is stored.

## Consequences

- **Accepted risk:** if the hook dies, one write inside the worktree or under `/tmp` may land before the runner stops the turn. The runner never commits it, and shell commands stay blocked.
- A global `~/.gemini/GEMINI.md` would be loaded into these agents.
- No cost is reported, so a task budget cannot stop an agy agent's own turns. The limits are the 15 minute timeout, the turn limits and `max_concurrent_tasks`.
- **Tested only against a fake `agy`:** the `hooks.json` format (taken from the agy online docs), the signed-out and quota output, the usage field names, the stream shape of MCP steps, and whether a denied call shows a stream step. If it does, every denial stops the turn.
- **Known open gaps:**
  - A command or search can read the run files without naming them (`grep -r Bearer ../..`, or the Grep tool on the data folder).
  - Command paths are resolved from the turn workdir, not from a subfolder the command starts in.
  - Command words are not followed through symlinks.
- The page badge and the `pnpm cli models` label are not built yet.
