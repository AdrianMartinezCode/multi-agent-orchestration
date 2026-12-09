# The web page

`pnpm cli serve` runs the agent loop and a web page on `127.0.0.1:7777`. The page is a React app in `web/` (Vite), built into `dist/web/` and served by the same process ([ADR 0041](../decisions/0041-react-page-vite.md), [ADR 0060](../decisions/0060-thread-centred-page.md)).

```sh
pnpm build:web              # build the page; again after pulling changes to web/
pnpm cli serve              # loop + page; prints http://127.0.0.1:7777/?token=...
```

Open the printed URL. The token changes on every start, so open the new URL after a restart.

**Addresses** ([ADR 0112](../decisions/0112-page-routes-in-the-url.md)): the page keeps its place in the URL, so reload, Back and shared links work: `/threads/<id>`, `/tasks/<id>`, `/workflows/<name>`, `/agents/<id>` (the board with that agent's drawer), `/db/<table>`. The server serves the page for these paths.

**What the page shows** ([ADR 0111](../decisions/0111-one-status-source-single-placement.md)):

- *Needs you* counts questions, approvals and tasks waiting on you (grouped Questions / Approvals; a task question has a `task` chip and an "Open task" link).
- A retrying turn is one line, "agent is retrying (2 of 3): reason". Cancelling is grey ("cancelled"), only a final failure is red; thread list, roster and Flow use the same words ("retrying", "failed"), and Flow shows an agent's state in that thread, not elsewhere.
- An approval shows once as a card with Repo, Branch and "Why ask" in plain words; the id, rule and full command are under "Full command and rule". The words for a rule live in `web/src/rule-words.ts`.
- The right panel has tabs Flow and Metrics (arrow keys switch; Hide closes it on narrow screens). There is one message box; its label names the conversation it writes into ("Writing in main thread to", "Writing in lead ↔ researcher to").

**Failures, tasks, agents and meters** ([ADR 0113](../decisions/0113-failure-card-task-tree-timeline-meters.md)):

- A failed message shows a card: who stopped, after how many attempts, the reason of each attempt (read from the stored turns, so it survives a reload), and **Retry**, which sends the message again (there is no model override on the server, so no "retry with another model").
- **Tasks** is a tree with filters Open (default), Needs you, Working, Done and All, with counts; tasks waiting on you come first and **New task** opens the form. On a phone Tasks and Database show the list, then the picked item with "‹ Back" (the address changes, so the browser's Back works); Database rows are cards.
- The agent drawer reads Role, Can talk to, Budget and Waiting on you; the raw definition is under "Raw definition".
- The right panel has a **Timeline** tab: a lane per agent, a bar per turn, a hatched gap while something waits for you ("No turns yet." before the first turn).
- A long thread title is clamped in the header with a "Show full title" toggle. A task's thread is titled with the task's input, not with an answer given to it.
- Budgets show as a bar and "$x of $y"; from 80 % it turns amber and says "near limit".

**Foundations** (first step of the operator-console redesign): `web/src/styles/tokens.css` holds a spacing scale (`--s-1`..`--s-6`, 4 to 32 px), a type scale (`--t-xs` 12 px to `--t-xl` 20 px; no text is smaller than 12 px) and `--rail`, the second neutral layer for lists. One time format, in `web/src/format.ts`: `clock` gives `13:14:38` (24 hours, whatever the browser's locale), `stamp` gives `Dec 8, 18:40`, and `when` picks one by day; messages, the Timeline axis (six labels), turns and cooldowns all use them. Icons come from `lucide-react` through `Icon` in `components/ui.tsx` (the Flow details button is a chevron, not an "i"). The empty Tasks pane reads "Select a task to see its steps, cost and messages."

**Workflows** (step 9 of the redesign; `/workflows` and `/workflows/<name>`, the **Workflows** link in the nav with the number of workflows): a list pane with search (name, description, owner, who attaches it) and a pane for the selected one. A list row shows the name, an owner chip (shared, team dev, agent builder), the description and "2 running · 7 runs" or "not attached · 0 runs"; a workflow that fails to load shows a "2 errors" chip and its first error instead of the description. The detail shows the folder and file count, the description, **Steps** as a row of cards (a column below 700 px) with each step's id and place, title, agent or "you approve (gate: human)", "N run here" where open runs are, and a line such as "fix goes back to review (next: review)" for each loop; **Runs · N** as a table (Task opens the task, Request opens its thread; Step chip `review 3/5`, State, Cost with the budget meter, Started); and **Attached to** (the team and the agents). A broken workflow shows its error text in place of the steps. Failed loads say "Could not load workflows: <reason>" or "Could not load workflow: <reason>" with **Try again**; the open workflow's runs refresh every 5 s.

**Metrics API** (step 11 of the redesign; the Metrics view is built on it in step 13): `GET /api/metrics` rolls the stored turns up for the whole database or for one thread, agent or task, over a time range, grouped by agent, thread, task or model, and the web client has it as `api.metrics({ by, scope?, since? })` (`web/src/api.ts`, types in `web/src/wire.ts`). A *turn* is a committed turn plus a message that died after at least one try, so `failedTurns` is a part of `turns`; the cost of a thread or task is the larger of its turns' sum and its tasks' sum, as on the thread list. Chain attempts come from the stored model calls; a fallback is a candidate after the first that answered. Step 12 adds `bucket` (`30m`, `1h` or `1d`) to the same call, for `series` (cost, turns and failed turns per bucket, zeros included), `failures` (the 50 newest) and `budgets`, and `api.metricsTurns({ agent?, thread?, since?, limit? })` for the turns of one agent or thread. A thread's total can be larger than the sum of its agents' costs (a task's cost can exceed its turns'), so do not expect them to be equal.

When the server runs in the background (for example a systemd service started by a hook), `serve --no-auth` drops the token for this machine: the page is always `http://127.0.0.1:7777/` ([ADR 0083](../decisions/0083-no-auth-local-page.md)). Reads need nothing, writes need the page's own `Origin` (a browser sends it), and the Host and Origin checks stay. Any local process can then use the API, so do not allow agents `curl` while it is on.

Only one server may use a database. A second `serve` or `run` on the same `--db` exits with `another server (pid N) is using …` ([ADR 0099](../decisions/0099-one-server-per-database.md)); with a systemd unit, do not also start `serve` by hand.

## What it shows

- **Top bar:** the views (**Threads**, **Tasks**, **Agents**, **Database**), a **Needs you** button counting the questions and approvals waiting for you (it opens a drawer with all of them), and the connection state. Below 700 px wide (phones from 390 px) the bar drops the title, shows **Needs you** as its count alone and the connection as its dot alone (all three stay for screen readers, the last two also as tooltips; [ADR 0105](../decisions/0105-top-bar-on-phones.md)), and the views scroll inside the bar if they still do not fit, so the page never scrolls sideways. The **Needs you** drawer, like every drawer, keeps Tab inside it, and its cards put their buttons on their own line when the drawer is narrow.
- **Rail:** **New thread**, the threads (marked running, needs you, failed or stopped), and the agents, grouped by team (the lead first, marked **lead**, then agents in no team); with no teams the list is flat, as before. Below 700 px wide the rail is hidden and the thread header's **Threads** button opens it as a drawer from the left; picking a thread or an agent closes it ([ADR 0107](../decisions/0107-threads-view-on-phones.md)). Each row shows the agent's state. Click an agent for its details: its team and role, definition (frontmatter with subagents, skills and capabilities by name, then **Role** from `agent.md`, **Soul** from `SOUL.md` and **Memory**, in the order the prompt reads them, [ADR 0103](../decisions/0103-agent-details-soul.md)), rule facts, sessions, pending messages and approvals, and its last turns step by step (model replies, tool calls and gate decisions, subagent steps nested), with each turn's tokens, cost and time.
- **Thread:** a header with the thread's title, its agents, **Metrics** (per-agent totals in the thread) and **Stop** (cancels the thread's queued and running messages; `pnpm cli cancel <thread>` does the same; finished turns stay done). Then your conversation, rendered as markdown (raw HTML shows as text, images are not loaded). Messages between agents show as compact rows that open their subconversation, failures show with their reason, and questions and approvals for the thread wait at the end. The box at the bottom posts as the human to whom you pick in **To**: the teams come first (`Software development — team:dev (lead: lead)`), then the agents grouped like the rail. The default stays an agent; a message sent to a team reads "to Software development via lead" in the conversation, and the picker remembers a team you wrote to last (Enter sends, Shift+Enter adds a line). Below 700 px the header puts its buttons above the title and **To** takes its own row. See [Teams](teams.md).
- **Flow:** the thread's subconversations as an indented tree (agents asking other agents, and each Claude subagent an agent used). Click a row to read that subconversation and write into it, or a subagent to read each run (the prompt, what it did, what it reported). Below 1100 px wide it opens from the thread's **Flow** button.
- **Tasks:** each task run live: its runs, subagents, subtasks, questions and result ([ADR 0070](../decisions/0070-watching-runs-live.md)). **New task for** offers teams and agents like **To**; a task sent to a team carries a `team:<id>` chip after the agent name, in the list, the task header and the subtask rows. See [Tasks and outside sessions](tasks-and-orchestrators.md).
- **Agents:** with teams, a summary line ("16 agents · Software development 6 · …") whose entries jump to each team, then a section per team (name, `team:<id>`, lead, size, description) with the lead's card first, marked **lead**, and **No team** last; a broken agent stays in its team ([ADR 0102](../decisions/0102-agents-tab-by-team.md)). With no teams it is one grid, as before. Each card shows the agent's model, who it takes tasks from (its `accepts_tasks_from`: "anyone" for `*`) and who it hands tasks to (what the gate allows a `create_task` outside any task: team routes and the agent's own rules count, [ADR 0104](../decisions/0104-task-routes-on-agent-cards.md)), who it can message and reach by message when it has `can_message` entries, and for each running turn how full its context is and, for Claude agents, the memory and CPU of its process.
- **Database:** the stored tables, read-only, newest first, page by page.

## HTTP API

Scripts can call the same API the page uses, with `Authorization: Bearer <token>` (with `--no-auth`, reads need no header):

| Area | Endpoints |
| --- | --- |
| Agents and teams | `GET /api/agents` (each entry has `team` and `teamRole` when in a team), `GET /api/agents/:id`, `GET /api/teams` (`id`, `name`, `description`, `lead`, `members`; read when the page loads) |
| Workflows | `GET /api/workflows` (`workflows`, `errors`, `unresolved`; a row has `name`, `owner`, `ownerId?`, `description?`, `files`, `subWorkflows`, `attachedBy`, `errors`, `runs`, `running`), `GET /api/workflows/:name` (the row without the counts, plus `dir`, `body`, `runs` and `steps`: the root files in router order with `id`, `title`, `order?`, `agent?`, `gate?`, `next?`; 404 for an unknown name); the same listing as `pnpm cli workflows --json` ([ADR 0115](../decisions/0115-thread-summary-and-workflows-api.md)) |
| Messages and log | `POST /api/messages`, `GET /api/log`, `GET /api/events` (SSE) |
| Threads | `GET /api/threads` (each thread has `costUsd?`, `budgetUsd?`, `activeAgents`, `lastAgent?`, `needsYou` and `failed`; the cost is the larger of the turn sum and the task sum, never both), `GET /api/threads/:id/graph`, `GET /api/threads/:id/messages?a=&b=`, `GET /api/threads/:id/subagents?agent=&type=`, `GET /api/threads/:id/metrics`, `POST /api/threads/:id/cancel` |
| Metrics | `GET /api/metrics?by=agent\|thread\|task\|model&scope=&since=` answers `{ summary, rows }`: `scope` is `all` (default), `thread:<id>`, `agent:<id>` or `task:<id>`; `since` is `1h`, `24h`, `7d`, `30d` or an ISO time. Every row has `key`, `models`, `context?` and the summary's fields: `costUsd`, `budgetUsd?`, `turns`, `agents`, `failedTurns`, `attempts`, `fallbacks`, `tokens {in, cached, out}`, `durationMs {p50, p95}`, `peakRssBytes?`, `cpuSeconds?`; by agent a row also has `configured?`, the agent's own `model:` as written. 400 for a bad `by`, `scope` or `since`. With `&bucket=30m\|1h\|1d` it also answers `series` (`[{at, costUsd, turns, failed}]`), `failures` (`[{at, kind: "turn"\|"delivery", agent, thread, text}]`) and `budgets` (`[{task, costUsd, budgetUsd}]`); 400 for a bad bucket or one that needs over 2000 points. `GET /api/metrics/turns?agent=&thread=&since=&limit=50` answers `{ rows }`, one per turn, newest first. See [ADR 0115](../decisions/0115-thread-summary-and-workflows-api.md) for what each number counts |
| Approvals | `GET /api/approvals`, `POST /api/approvals/:id` |
| Questions | `GET /api/questions`, `POST /api/questions/:id` |
| Database | `GET /api/db`, `GET /api/db/:table` |

The server listens on `127.0.0.1` only ([ADR 0005](../decisions/0005-local-only.md)).

## Trying the page without a model

These scripts build the page and serve it on port 7799 with their own database under `data/`, writing the page URL (with its token) to a `url` file:

| Command | What you get |
| --- | --- |
| `pnpm sandbox` | An empty database (`data/sandbox/`). |
| `pnpm sandbox:demo` | Seeded threads showing every page state: tree, subagents, metrics, a question, an approval, failures. No model calls. |
| `pnpm sandbox:live` | The demo database, with Claude agents played by a slow scripted stand-in for `claude` (`serve --claude-bin`), so you can watch running turns at no cost. |
| `pnpm sandbox:routing [port]` | Native agents on a chain, a router and a fixed model, answered by a fake OpenAI-compatible server. URL in `data/sandbox-routing/url`. |
| `pnpm sandbox:tasks [port]` | The researcher played by a scripted Agent SDK `query()`, with an `external:term` caller. See [Tasks and outside sessions](tasks-and-orchestrators.md). |

Stop a sandbox with `pkill -f "[c]li.ts serve --port 7799"`.

## Checking the page in a browser

`.mcp.json` declares a `browser` MCP server (Playwright, headless, allowed to reach only port 7799) that Claude Code uses to open the sandbox page, click, type and take screenshots ([ADR 0056](../decisions/0056-browser-check.md)). Run `pnpm browser:install` once to download its Chromium, then approve the server when Claude Code asks. `pnpm test:e2e` builds the page and drives it in headless Chromium against the routing sandbox.

The `ui` team's agents check the page with the `browser` capability ([ADR 0101](../decisions/0101-ui-quality-team.md), [capabilities](capabilities.md)). The evaluator and the designer start the page themselves with the `devserver` capability ([ADR 0106](../decisions/0106-devserver-capability.md)): it runs `pnpm sandbox:ui {port}` in their worktree on a free port and stops at the end of their turn. `pnpm sandbox:ui [port] [minutes]` serves the live demo page (`sandbox:live`'s seeded database and scripted Claude, no cost) on another port (default 7798), writes its URL to `data/sandbox-ui-<port>/url` and stops itself after 30 minutes; you can also run it yourself to look at what they see. Send work to `team:ui`: an audit, a feature to check against its spec, a piece of feedback, or a view to redesign.
