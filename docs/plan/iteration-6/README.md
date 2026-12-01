# Iteration 6 plan: the page as a React app

Status: built (2026-12-01); the browser click-through (checklist items 2–7) is the human's. Server-side checks and notes are in [E5](E5-db-tab.md#as-built). Requirements and decisions confirmed by the human on 2026-12-01.

Scope comes from [architecture.md § Iterations 2 to 7](../../architecture.md#iterations-2-to-7) and [§ UI](../../architecture.md#ui-iteration-2). Words used below (thread, subconversation, instance) are defined in [architecture.md § Conversations and instances](../../architecture.md#conversations-and-instances) and [ADR 0040](../../decisions/0040-subconversations-and-agent-kinds.md). Test: **everything the single-file page does works in the React page; the human reviews a thread's subconversation graph and writes into one subconversation.**

The single-file page (ADR 0019) is hard to customise. This iteration replaces it with a React app built by a small build step, keeping the same API, live events, access checks and the no-HTML-from-strings rule, then adds the views the human asked for.

## Requirements from the human

1. **Conversation with a subconversation graph.** When the human talks with an agent in a thread, every message between other agents in that thread shows in a right-hand panel of the same conversation, as a directed graph of subconversations rooted at the human (A asks B, B asks C, C asks D gives `human → A → B → C → D`). Selecting one shows its messages; the human can write into it.
2. **Markdown rendered.** Message bodies and answers are shown formatted.
3. **Agent details in one click:** definition, rules, sessions, pending messages and approvals, internal loop.
4. **Database tab:** the stored data about agents.
5. **Message input:** Enter sends; Shift+Enter inserts a new line.

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [React app at parity](E0-react.md) | `web/` (Vite, React, TypeScript), build served by Hono, CSP for built assets, API client, live-events hook, every current view rebuilt, `page.html` removed | none |
| E1 | [Messages: markdown and input](E1-messages.md) | sanitised markdown rendering, Enter / Shift+Enter textarea | E0 |
| E2 | [Cause link and thread graph](E2-graph-api.md) | `messages.cause` (schema v6) set by every sender, `GET /api/threads`, `GET /api/threads/:id/graph` | none |
| E3 | [Conversation view](E3-conversation.md) | thread list, main chat, right-hand subconversation tree (hand-drawn SVG), subconversation messages, writing into one | E1, E2 |
| E4 | [Turn steps and agent details](E4-agent-details.md) | `turn_steps` table, `GET /api/agents/:id`, details panel | E0 |
| E5 | [Database tab and the checklist](E5-db-tab.md) | `GET /api/db/:table`, read-only table view, manual checklist, iteration close | E0, E3, E4 |

```
E0 ── E1 ──┐
           ├── E3 ──┐
E2 ────────┘        ├── E5
E0 ── E4 ───────────┘
```

E2 is server-only and can be built in parallel with E0 and E1.

## Iteration checklist

1. [x] `pnpm check` builds the web app and passes, including component tests.
2. [ ] With `pnpm cli serve`, the React page shows the agent board, live transcript, post box, "Needs you" panel (approve and reject work) and `reachable/2`, like the old page did.
3. [ ] A message with markdown (heading, list, code block, link, inline HTML) renders formatted; the inline HTML shows as text, not markup.
4. [ ] Enter sends; Shift+Enter adds a line; Enter while an input method is composing does not send.
5. [ ] Human → planner → coder → researcher in one thread: the right panel draws `human → planner → coder → researcher`; selecting `coder → researcher` shows both directions; writing into it reaches the chosen agent in the same thread, and the agent answers.
6. [ ] An agent's details show its frontmatter and prompt, the rule facts about it, its sessions, queued messages, pending approvals and the steps of its last turns (model calls and tool calls), also after a restart.
7. [ ] The database tab lists rows of each allowed table, newest first, page by page; nothing can be edited from it.

| Checklist item | Proven by |
| --- | --- |
| 1 | every epic's tests |
| 2 | E0 tests; manual in E5 |
| 3, 4 | E1 tests; manual in E5 |
| 5 | E2, E3 tests; manual in E5 |
| 6 | E4 tests; manual in E5 |
| 7 | E5 tests and manual |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **React + Vite in `web/`, built into `dist/web/`, served by the same Hono server.** No dev server is needed to use the app: `pnpm build:web` writes static files and `serve` serves them, with `index.html` at `/` and hashed assets under `/assets/`. The token cookie, Host and Origin checks and API stay as they are. `pnpm check` runs the build. The CSP allows only `'self'` scripts and styles (no inline code, no `unsafe-eval`), `connect-src 'self'`. Supersedes ADR 0019. (ADR in E0.)
2. **No HTML from strings, still.** React renders text by default; `dangerouslySetInnerHTML` is banned by lint. Markdown is turned into React elements by `react-markdown` with raw HTML disabled and `rehype-sanitize`; links get `rel="noreferrer noopener"` and open in a new tab. (ADR in E1.)
3. **Every message records its cause.** `messages.cause` holds the id of the message whose turn sent it: native sends, agentbus sends and approval wake-ups set it; human messages and `source:*` events leave it empty. A message written before the column existed has no cause; the graph then attaches it by order (the latest delivery to its sender earlier in the thread). (ADR in E2.)
4. **The thread graph is derived on read.** `GET /api/threads/:id/graph` returns nodes (the human or source, and each agent), subconversations (unordered agent pairs with message counts) and edges (opener → asked, from the first message between the pair and its cause). Nothing new is stored for the graph beyond `cause`. (ADR in E2.)
5. **The tree is hand-drawn SVG.** A small layout function places each node by depth (column) and order of first appearance (row); edges are straight or elbow lines. An agent reached by two paths appears once, with an extra edge. A graph library is deferred until graphs outgrow this. (ADR in E3.)
6. **Writing into a subconversation: the human picks the agent.** The composer under a selected subconversation shows both agents; the human chooses the recipient, and the message is an ordinary human message in the same thread (hops 0, as `postFromHuman` does today). (ADR in E3.)
7. **Turn steps are stored.** Model calls and tool calls of each turn are written to `turn_steps(message_id, seq, kind, data)` when the turn commits, so details survive restarts. Live events stay as they are (ADR 0017); the store gets the same steps after commit. (ADR in E4.)
8. **The database tab is read-only and allow-listed.** `GET /api/db/:table?before=&limit=` serves only messages, turns, turn_steps, audit, sessions, approvals and schedules, newest first, at most 200 rows per page, behind the page token. No SQL from the client, no writes. (ADR in E5.)

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR/docs), PR against `main`, tick acceptance boxes and add "As built" notes when done. Component tests use Vitest with jsdom and Testing Library; no browser is needed for `pnpm check`.

## Out of scope

Static and instantiated agents, instance routing, effort for Claude agents and Claude subagents (iteration 7, see [architecture](../../architecture.md#conversations-and-instances)); a graph library; editing agents, rules or data from the page; themes beyond light and dark following the system; authentication beyond the startup token; mobile layout beyond not breaking.
