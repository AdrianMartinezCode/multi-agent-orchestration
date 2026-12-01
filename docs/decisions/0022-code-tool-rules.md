# 0022. Gate rules for Claude Code tools

- Status: accepted; `ToolSearch` added to `read_only_tool/1` by [0027](0027-claude-invocation-flags.md)
- Date: 2026-12-01

## Context

With ADR 0021 every Claude Code tool call reaches the gate as `{ kind: "tool", tool, input }`. The iteration 3 test needs edits in a worktree to pass and a Bash command to be blocked with its rule shown. The rules must stay explainable (one named rule per decision) and portable to Prolog in iteration 4.

## Decision

Rules added after the native ones, first match wins, each named like its future predicate:

| Rule | Decision |
| --- | --- |
| `read_only_tool/1` | `Read`, `Glob`, `Grep`, `LS`, `TodoWrite` → allow |
| `edit_in_workspace/2` | `Edit`, `Write`, `MultiEdit` (`file_path`), `NotebookEdit` (`notebook_path`) → allow when the path resolves inside the turn's worktree, else deny |
| `bash_simple/1` | `Bash` whose command holds `;`, `&`, `\|`, a backtick, `$(`, `<`, `>` or a newline → deny |
| `bash_allowed/2` | `Bash` whose command equals an entry of the agent's `bash` frontmatter list or starts with it plus a space → allow, else deny |
| `agentbus_tool/1` | `mcp__agentbus__*` → allow; the agentbus tool runs the gate on its own action (E2) |
| `default_deny/0` | anything else (web tools, other MCP servers, unknown tools) |

- **Bash is an allow-list of prefixes**, matched on whole words after collapsing spaces (`ls` does not allow `lsof`). Deny-lists of dangerous commands are easy to get around; a short list of what the agent needs is not.
- **Compound commands are denied outright** so `bash_allowed` can look at the first words only: `ls && rm -rf /` would otherwise pass as `ls`. Claude can run the parts as separate calls.
- **The worktree path comes from the gate input (`workdir`)**, so the gate stays pure. Paths are compared without resolving symlinks.
- `Read` is allowed anywhere for now; Claude Code's own permission layer (`permissions.deny`, ADR to come in E3) keeps it off secrets such as `.env`.

## Consequences

- These cases join `test/gate.cases.ts`, the contract the Prolog gate must pass unchanged.
- An agent can be made safer or more capable by editing its `bash` list; the next turn uses it.
- A symlink inside the worktree pointing outside it would pass `edit_in_workspace`. Acceptable for a local, single-user tool; revisit if worktrees ever hold untrusted content.
- Some useful commands (`cd x && pnpm test`, pipes) are refused. Claude sees the rule and can split the call.
