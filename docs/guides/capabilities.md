# Capabilities

A capability is an extra power an agent opts into, such as a browser. Each one is an MCP server the runtime starts for the agent's turn, offered the same way to native and Claude agents and gated by one rule ([ADR 0100](../decisions/0100-capabilities.md)).

| Capability | What it gives | Server |
| --- | --- | --- |
| `browser` | Headless Chromium: open pages, read the accessibility snapshot, click and type, screenshots, JavaScript in the page, console messages, network requests | Playwright MCP (`@playwright/mcp`) |
| `devserver` | Start a dev server the agent declares in its worktree on a free local port, wait until it answers, return its URL; stopped at turn end | Our own (`src/adapters/out/capabilities/devserver.ts`) |

## Giving an agent a capability

In `agent.md` (runners `native`, `claude-cli`, `claude-sdk`):

```yaml
capabilities: [browser]
```

or with options:

```yaml
capabilities:
  browser:
    origins: ["http://localhost:5173", "http://127.0.0.1:7799"]
    viewport: 1280x720
```

The agent's system prompt gets a `## Capabilities` section on how to use it. Its tools are named `mcp__<capability>__<tool>` for every kind of agent, for example `mcp__browser__browser_navigate`.

Each turn starts the server fresh and stops it at the end, so a browser starts empty every turn: no cookies, logins or tabs from an earlier turn.

### Browser options

| Option | Default | Meaning |
| --- | --- | --- |
| `origins` | all | Origins the browser may request (`--allowed-origins`). A convenience, not a security boundary: redirects are not checked. |
| `blocked_origins` | none | Origins it may never request; checked first. |
| `headless` | `true` | `false` opens a window (needs a display). |
| `viewport` | Playwright's | `1280x720`. |
| `device` | none | A device to emulate, such as `iPhone 15`. |
| `file_urls` | `false` | Lets the browser open `file://` URLs (`--allow-unrestricted-file-access`). Narrow which files with the agent's own rules, as `ui-designer` does for its mockups ([ADR 0101](../decisions/0101-ui-quality-team.md)). |

Screenshots and snapshots are saved in `data/capabilities/browser/<agent>/` (git-ignored) and linked by absolute path, so a Claude agent can `Read` one back. Native agents get no images in tool results; `browser_snapshot` gives them the page structure as text.

Download Chromium once per machine with `pnpm browser:install`. `pnpm smoke:capability [url]` starts the browser as a native turn would, with no model, opens the URL and takes a screenshot.

What a browser can reach: pages on the internet and servers running on this machine. Bash runs in the foreground only, so an agent that must start the page it checks needs the `devserver` capability below; otherwise run the server first and name its URL in the task.

### Devserver options

`devserver` has no defaults: it needs the commands the agent may start, by name ([ADR 0106](../decisions/0106-devserver-capability.md)).

```yaml
capabilities:
  browser: {}
  devserver:
    commands:
      ui: { run: "pnpm sandbox:ui {port}", url_file: "data/sandbox-ui-{port}/url" }
      web: "pnpm --dir web dev --port {port} --strictPort"
    timeout: 180
```

| Option | Default | Meaning |
| --- | --- | --- |
| `commands` | required | Names (`[a-z][a-z0-9_-]*`) to a command: a string, or `{ run, url_file }`. |
| `commands.<name>.run` | | The program and its arguments, split on spaces and run **without a shell** (no quotes, pipes, `&&`, redirects, globs or `$VAR`). `{port}` becomes the free port; `PORT` is also set. |
| `commands.<name>.url_file` | none | A file inside the working directory the server writes its URL to (with a token, say); `{port}` is replaced. Without it the URL is `http://127.0.0.1:<port>/` (or `localhost` if it answers only on IPv6). |
| `timeout` | `180` | Seconds a server has to answer before it is stopped (at most 900). |

Tools (input `{ name }`): `devserver_start` starts it in the turn's working directory (the agent's worktree) on a port the OS picks (never 7777 or 7799) and waits until it answers HTTP, at most 45 s per call; while it is still starting the reply says so and the agent calls again. `devserver_stop` stops it, `devserver_logs` shows its last output. Every server stops when the turn ends. The command sees the worktree as it is, so install dependencies first and restart after switching branch.

A command that runs `npm` is refused where the working directory has no `package.json`: npm would otherwise run the script of a parent folder's project. `ux-evaluator` has `dev` (`npm run dev -- --port {port}`) and `start` (`npm start`) for the page of another repo, beside `ui` for this one.

## How the gate decides

A call to `mcp__<cap>__<tool>` is the action `tool(Name, capability(Cap, Tool, Target))`, where `Target` is what the call reaches (a URL for `browser_navigate` and `browser_tabs`, the command name for `devserver_*`) or `none`.

| Rule | Decides |
| --- | --- |
| `capability_denied/2` | Tools a capability never allows: `browser_run_code_unsafe` (runs code in the server's Node). |
| `capability_allowed/2` | Allows the tools of the capabilities the agent lists; denies the rest. |
| `tainted_thread/1` | In a thread holding an outside event, risky tools ask: `browser_file_upload`, `browser_fill_form`, `browser_type`, `devserver_start`. |

An agent's own rules can tighten this ([rules and approvals](rules-and-approvals.md)). For example, only local pages:

```prolog
% agentbus/agents/debugger/rules/browser.pl
restrict(tool(_, capability(browser, browser_navigate, URL)), deny, local_pages_only) :-
    \+ sub_atom(URL, 0, _, _, 'http://localhost'),
    \+ sub_atom(URL, 0, _, _, 'http://127.0.0.1').
```

## Adding a capability

1. Write `src/adapters/out/capabilities/<name>.ts` exporting a `Capability` (`src/core/agent/domain/model/capability.ts`):
   - `name`: lowercase, also the MCP server name.
   - `description`: one line.
   - `parseOptions(raw, fail)`: read the agent's options (`null` when it gave none); call `fail("…")` on a bad value.
   - `server(options, ctx)`: the stdio command, `{ command, args, env? }`. `ctx` has the agent id, `outputDir` (`data/capabilities/<name>/<agent>`) and `images` (whether the model sees images). Prefer a package dependency run with `process.execPath` over `npx`. A server of our own can live in the same file, run as a script (`devserver.ts` does this).
   - `prompt(options)`: what the agent needs to know to use it well.
   - `denied`: tools never allowed. `risky`: tools that send data out or change things outside the machine.
   - `target(tool, input)`: optional, what a call reaches, for agents' own rules.
2. Add it to `CAPABILITIES` in `src/adapters/out/capabilities/registry.ts`.
3. Add gate cases in `test/gate.cases.ts` (allowed, denied without the capability, its denied and risky tools) and option tests next to `test/capabilities.test.ts`.
4. Write an ADR for what it allows and why, and add a row to the table at the top of this guide.

No runner, prompt or `gate.pl` change is needed: the runners, the system prompt and the gate facts all read the registry.
