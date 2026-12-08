# multi-agent-orquestration

A local TypeScript environment where LLM agents, each a folder of markdown files, message each other through a durable SQLite queue. Every action goes through one gate. Design: [docs/architecture.md](docs/architecture.md).

## Quick start

Needs Node 24 and pnpm.

```sh
pnpm install
cp .env.example .env        # add OPENROUTER_API_KEY, or run Ollama and set `model: local` in agents/*/agent.md
pnpm check                  # typecheck, lint, tests (no model needed)
```

The agents in `agents/` are Claude Code agents for everyday development (see [the roster](#the-agents)). Send one a message, run it, read what happened:

```sh
pnpm cli send scout "Where does a task's first message get its body?"
pnpm cli run --once         # runs turns until the queue is empty
pnpm cli log                # messages, denied actions, final answers
```

`run` without `--once` keeps polling until Ctrl-C. Options: `--thread <id>` (on `send` and `log`), `--limit <n>` (on `log`), `--db <path>` (default `data/agents.db`), `--agents <dir>` (default `agents/`).

## Web page

```sh
pnpm build:web              # build the page into dist/web (again after pulling changes to web/)
pnpm cli serve              # agent loop + page on 127.0.0.1:7777
```

The page is a React app in `web/` (Vite). Open the printed `http://127.0.0.1:7777/?token=...` URL (ADR 0060):

- **Top bar:** the views (**Threads**, **Agents**, **Database**), a **Needs you** button counting the questions and approvals waiting for you (it opens a drawer with all of them), and the connection state.
- **Rail:** **New thread**, the threads (marked running, needs you, failed or stopped), and one line per agent with its state; click an agent for its details: definition, rule facts, sessions, pending messages and approvals, and its last turns step by step (model replies, tool calls and gate decisions, subagent steps nested), with each turn's tokens, cost and time.
- **Thread:** a header with the thread's title, its agents, **Metrics** (per-agent totals in the thread, idle or not) and **Stop** (cancels the thread's queued and running messages, for a message sent by mistake; `pnpm cli cancel <thread>` does the same; finished turns stay done). Then your conversation, rendered as markdown (raw HTML shows as text, images are not loaded). Messages between agents show as compact rows that open their subconversation, failures show with their reason, and questions and approvals for this thread wait at the end, with one button per option, Approve, or Reject with a reason. The box at the bottom posts as the human to the agent you pick (Enter sends, Shift+Enter adds a line).
- **Flow:** the thread's subconversations as an indented tree (agents asking other agents, and each Claude subagent an agent used). Click a row to read that subconversation and write into it, or a subagent to read each run (the prompt, what it did, what it reported). Below 1100 px wide it opens from the thread's **Flow** button.
- **Agents view:** a card per agent with its model, who it can message and reach, and for each running turn how full its context is and, for Claude agents, the memory and CPU of its process.
- **Database view:** the stored tables read-only, newest first, page by page.

The token changes on every start; open the new URL after a restart. Scripts can call the API with `Authorization: Bearer <token>` (`GET /api/agents`, `GET /api/log`, `POST /api/messages`, `GET /api/events`, `GET /api/approvals`, `POST /api/approvals/:id`, `GET /api/questions`, `POST /api/questions/:id`, `GET /api/agents/:id`, `GET /api/db`, `GET /api/db/:table`, `GET /api/threads`, `GET /api/threads/:id/graph`, `GET /api/threads/:id/messages?a=&b=`, `GET /api/threads/:id/subagents?agent=&type=`, `GET /api/threads/:id/metrics`, `POST /api/threads/:id/cancel`).

## Agents

Each folder under `agents/` is an agent: `agent.md` holds frontmatter (`model`, `can_message`, `route` — `provider` by default — and `kind`) and the system prompt; `memory/MEMORY.md` holds notes the agent saves. Edits apply on the agent's next turn. Model aliases live in `config/models.json`; an optional `context` (tokens) per alias lets the page show how full a native turn's context is (ADR 0053).

`kind: static` (the default) runs one turn of the agent at a time; a message waits while its turn runs, whatever the thread. `kind: instantiated` runs one turn per thread, and threads in parallel (every agent in `agents/` is one): a reply reaches the instance already working in that thread, a new thread starts a new one. `run` and `serve` run up to 4 turns at once (`--parallel <n>`; `--parallel 1` runs them one by one); agent cards show `thinking · 2` while two run.

## The agents

Every agent in `agents/` is a Claude Code agent (`route: claude-code`, `runner: sdk`) that takes tasks, works in its own git worktree of the repo the task names, and returns a result in a fixed shape. Why these and not others: [docs/research/dev-agents](docs/research/dev-agents/README.md) ([ADR 0075](docs/decisions/0075-dev-agent-roster.md)).

| Agent | Give it | You get back |
| --- | --- | --- |
| `scout` | a question about a codebase | a map: `file:line` entry points, the flow, files to read, risks |
| `architect` | a feature or change request | a spec: goal, design, files, tests to write, done-when checks |
| `builder` | a spec or a clear change | a branch with tests written first, and the checks it ran |
| `reviewer` | a branch (and base, spec) | validated correctness findings with `file:line`, or "no findings" |
| `debugger` | a failing test, stack trace, CI log or bug report | the root cause and a fix branch with a reproduction test |
| `lead` | a feature request | the whole flow above: spec, your approval, build, review, one fix round; a reviewed branch |
| `researcher` | a question needing outside sources | a cited report |

Only `builder` and `debugger` change code, each on its own branch; nothing is pushed or merged, you review and merge. Hand them work from a Claude session with the `orchestrate` skill (`plugin/`), from the page, or with `pnpm cli send`. A task names the repo with `workspace`; agents accept any git repo under your home folder (`workspaces: ["~"]`) and default to this repo.

They run on your Claude subscription: Claude Code installed and logged in (`claude` on the PATH). Budgets per task are in each `agent.md` (`max_budget_usd`). Each turn runs in a worktree on its own branch (`data/worktrees/...`, or `<repo>/.git/worktrees` for a named repo); `pnpm cli worktrees` lists them and `pnpm cli worktrees --prune` removes the idle ones with no changes and no commits. Frontmatter for Claude agents: [docs/guides/adding-an-agent.md](docs/guides/adding-an-agent.md).

```sh
pnpm cli serve
pnpm cli send debugger "pnpm test fails in test/store.test.ts since this morning; find out why"
```

`run` works too: it starts the same server on a free port so Claude can reach the gate.

## Rules

The gate's rules are Prolog, in `rules/` (run by SWI-Prolog through swipl-wasm inside the Node process):

- `rules/gate.pl`: `decide_rule(Agent, Action, Decision, Rule)` clauses, tried in order; the first that applies wins and names the rule shown in `log` (`denied by can_message`). `default_deny/0` is last. A rule may answer `ask` instead of `allow` or `deny` (see Approvals).
- `rules/reach.pl`: `reachable(From, To)` over `can_message`; `GET /api/agents` and the page show which agents each agent can reach.
- In a thread that holds an outside event (see Outside events), a Claude agent's Bash command or edit, or a send to a Claude agent, that the rules would allow needs your approval instead (`needs approval by tainted_thread`).
- `rules/limits.pl`: `max_hops` (how far a message chain may go from the human's message) and `max_thread_turns` (turns per thread). A ping-pong between agents stops with `denied by hop_limit` or `denied by turn_limit`.

Edit a file and the next decision uses it, no restart. If the rules do not load (a syntax error, say), every action is denied with `rules_error`, the error prints once in the `serve`/`run` output, and queued messages wait instead of running; fix the file and decisions go back to normal. Agents are not meant to edit `rules/`: native agents have no file tools, and Claude agents' edit tools work only inside their worktree. A `bash:` prefix that runs code (such as `node`) could still write elsewhere, so keep those lists short.

## Checking the page in a browser

`pnpm sandbox` builds the page and serves it on port 7799 with a fresh database in `data/sandbox/` (`pnpm sandbox:demo` first fills it with demo threads showing every state the page has, without calling a model; `pnpm sandbox:live` also runs Claude agents with a slow scripted stand-in, `serve --claude-bin`, so running turns can be seen at no cost), writing the page URL to `data/sandbox/url` (`serve --url-file <path>` does the same for any server). `.mcp.json` declares a `browser` MCP server (Playwright, headless, allowed to reach only port 7799) that Claude Code uses to open that page, click, type and take screenshots. Run `pnpm browser:install` once to download its Chromium, then approve the server when Claude Code asks (ADR 0056).

## Approvals

When a rule answers `ask`, the action does not run: the agent is told it needs approval and ends its turn, and the request waits for you.

```sh
pnpm cli approvals                         # list pending requests with their ids
pnpm cli approve 1a2b3c4d                  # the agent gets "Approved: ... Retry it now."
pnpm cli reject 1a2b3c4d --reason "not now"
```

Approving lets that exact action through once (`allowed by approved` in `log`); the same action later asks again. `log` marks a waiting action with `?`. The API has the same: `GET /api/approvals`, `POST /api/approvals/<id>` with `{ "approve": true }`.

## Questions

Any agent can ask you something with the `ask_human` tool, with up to six options or none for a free answer. It ends its turn; your answer reaches it as a message in the same thread, and it goes on from there.

```sh
pnpm cli questions                         # list pending questions with their ids and options
pnpm cli answer 5e6f7a8b "Python"          # an exact option is chosen; other text is a free answer
```

`log` shows a question as `? human`. The API: `GET /api/questions`, `POST /api/questions/<id>` with `{ "choices": ["Python"] }`, `{ "text": "..." }` or both. Answering "Approve" to a question grants nothing: only rules and approvals decide what an agent may do.

## Outside events

Webhooks and schedules can wake an agent. Copy `config/events.example.json` to `config/events.json`:

```json
{
  "webhooks": { "ci": { "to": "researcher", "secretEnv": "WEBHOOK_CI_SECRET" } },
  "schedules": { "nightly-review": { "to": "reviewer", "every": "1d", "at": "07:00", "body": "Review main since yesterday." } }
}
```

- A webhook is `POST /hooks/<name>` on the running server, with `Authorization: Bearer <secret>`, where the secret is in the environment variable named by `secretEnv` (for example in `.env`). The body (up to 64 KB) becomes the message:

  ```sh
  curl -X POST http://127.0.0.1:7777/hooks/ci -H "Authorization: Bearer $WEBHOOK_CI_SECRET" -d '{"build":"failed"}'
  ```

  The server listens on 127.0.0.1 only; exposing it (a tunnel) is up to you.
- A schedule fires while `serve` or `run` is running: `every` is `15m`, `2h` or `1d`, and `at` (local `HH:MM`) is for day schedules. A schedule missed while stopped fires once on the next start.
- Each event starts a new thread from `source:<name>`. Agents get the body marked as untrusted data, not instructions. Bad entries are printed at start and skipped; edit the file and restart to change sources.
