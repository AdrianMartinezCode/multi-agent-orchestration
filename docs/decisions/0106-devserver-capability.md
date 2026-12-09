# 0106. A devserver capability: agents start the page they browse

- Status: accepted
- Date: 2026-12-09

## Context

The `browser` capability ([0100](0100-capabilities.md)) reaches only servers that are already running, and an agent's Bash runs in the foreground only ([0080](0080-foreground-subagents.md)): a command that keeps running blocks the turn until it times out. So no agent can start a dev server and then browse it. The UI team ([0101](0101-ui-quality-team.md)) works around this by asking the human to run `pnpm sandbox:ui <port>` and paste the URL, twice per change: once to evaluate the page, and again from the builder's branch before the check. That is the one manual step left between a piece of feedback and a checked branch.

[0100](0100-capabilities.md) names a dev-server capability as the next piece. A capability is the right shape: a long-lived child process owned by the turn, offered the same way to every runner and gated by one rule, which is what Bash in the background is not.

## Decision

- **A `devserver` capability** in `src/capabilities/devserver.ts`, one line in the registry. The file is both the definition and the MCP server: run with the server's Node and `tsx` (`--import`), its parsed options as JSON in `argv`. It uses the MCP SDK's low-level `Server`, so no schema library is added.
- **Commands are declared, not chosen.** `agent.md` lists them by name; the agent picks a name, never a command line:

  ```yaml
  capabilities:
    devserver:
      commands:
        ui: { run: "pnpm sandbox:ui {port}", url_file: "data/sandbox-ui-{port}/url" }
      timeout: 180
  ```

  A command is a string or `{ run, url_file }`. `run` is split on spaces and started without a shell; quotes, pipes, redirects, globs and variables are refused at load, so a command never means more than it says. `{port}` is replaced in `run` and `url_file`, and `PORT` is set in its environment. `url_file` is a path inside the working directory where the server writes its URL; it is deleted before the start so an old file cannot pass for the new one. `timeout` (seconds, default 180, at most 900) is how long a server has to answer.
- **Tools**, input `{ name }` (an enum of the declared names):
  - `devserver_start`: if not running, start it in the turn's working directory (the agent's worktree for Claude agents, inherited by the MCP server) on a free port on `127.0.0.1`, in its own process group. Wait until it answers HTTP on `127.0.0.1` or `[::1]` (any status) and, with `url_file`, until that file has a URL. Return that URL, or `http://127.0.0.1:<port>/`. One call waits at most 45 s, under MCP clients' 60 s request timeout. If the server is still starting, the reply says so and the agent calls again; past `timeout` it is stopped and the call fails with its last output. A server that exits early fails the call with its last 30 lines.
  - `devserver_stop`: stop its process group (SIGTERM, SIGKILL after 5 s).
  - `devserver_logs`: its state and last lines of stdout and stderr (400 kept).
- **Stopped at turn end.** The MCP server lives for one turn, like every capability. When its client goes away (stdin closes, or SIGTERM or SIGINT), it stops every process group it started, then exits.
- **Gate.** No new rule: `capability_allowed/2` allows the tools to agents that list `devserver`. `devserver_start` is **risky**, so it asks in a tainted thread, since it runs a program. Stop and logs are not. The target is the command name, so an agent's `restrict/3` rules can narrow by name. Nothing is denied outright.
- **Agents.** `ux-evaluator` and `ui-designer` get `devserver` with the `ui` command above. The evaluator starts the page from its worktree, installing dependencies first when the worktree has none. For a `check` it checks out the builder's branch before starting it. The designer may start it for a state the findings lack. `ui-lead` no longer asks the caller for a URL for this repo's page, only for another repo's. The `page-capture` skill says how to start, wait, restart after switching branch, and read the logs.
- **Supersedes in part [0101](0101-ui-quality-team.md).** Under 0101 the caller started `sandbox:ui` and the lead asked for its URL. 0101 rejected "Letting agents start the page themselves" in its Alternatives until a dev-server capability existed, and its first Consequence was that the human starts the page twice per change. Both no longer hold: the agents start the page, and the human's only step is the approval. 0101's status says so; the rest of 0101 stands.
- **Ports.** The OS picks a free port on `127.0.0.1` for each start (`listen(0)`), so two evaluators running at once get different ports, and so different `data/sandbox-ui-<port>/` folders. Ports 7777 (the server) and 7799 (the human's sandbox) are never handed out, even if free. The server stops when the turn ends; `sandbox:ui`'s own 30-minute timer is only a safety net. The port is free when picked but not held, so another process can take it before the command binds it. The command then exits with `EADDRINUSE`, and `devserver_start` says the port was taken and that the next start gets a new one. With no `url_file`, an HTTP server that took the port could pass for ours; `url_file` closes that gap.

## Alternatives considered

- **Background Bash for agents.** It would undo [0080](0080-foreground-subagents.md) for every command, leave processes that outlive the turn, and give the gate a shell line instead of a name.
- **A free-form command argument** (`devserver_start(command)`). That would turn the capability into a second Bash that keeps running. Declared names keep the human's frontmatter as the list of what may run.
- **Running through a shell** (`sh -c`). It allows `&&` chains and variables that the gate never sees. A command that needs them belongs in a script or a `package.json` script.
- **A port chosen by the agent.** Agents would collide with each other, with the human's sandbox on 7799 and with the server on 7777. The OS picks a free port instead.
- **Waiting without a per-call cap.** Native turns use the MCP SDK's default 60 s request timeout, and `pnpm sandbox:ui` builds the page first. A "still starting" reply works with every client.

## Consequences

- A UI change can go from feedback to a checked branch with no manual step but the approval.
- The command runs on the worktree as it is: a fresh worktree must install dependencies first (`pnpm install --frozen-lockfile`, already in both agents' `bash:` and in the `page-capture` skill; under a second from the pnpm store). `devserver_start` does not install by itself: it runs only the declared command.
- A server lasts one turn. A flow that spans turns starts it again. `sandbox:ui` reseeds its database each time, so state does not carry over.
- If the MCP server is killed outright (SIGKILL), its children are orphaned. `sandbox:ui` still stops itself after 30 minutes. Other commands have no such limit.
- Native agents have no worktree. Their servers start in the server's own checkout, so no native agent has `devserver` for now.
- A real run with the UI team starting its own page is pending.
