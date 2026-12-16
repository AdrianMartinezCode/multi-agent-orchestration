# Rules, approvals and questions

Every action an agent takes (sending a message, a Bash command, an edit, a web fetch, handing a task) asks one gate first. The gate is Prolog, in `rules/`, run by SWI-Prolog through swipl-wasm inside the Node process ([ADR 0031](../decisions/0031-prolog-engine.md), [ADR 0034](../decisions/0034-rules-folder-reload-one-gate.md)). Each agent's frontmatter becomes Prolog facts, so a new agent needs no Prolog.

## Rules

- `rules/gate.pl`: `decide_rule(Agent, Action, Decision, Rule)` clauses, tried in order. The first that applies wins and names the rule shown in `log` (`denied by can_message`). `default_deny/0` is last. A rule may answer `ask` instead of `allow` or `deny` (see Approvals).
- `rules/reach.pl`: `reachable(From, To)` over `can_message`, and `hands_task(From, To)`, whether `decide/4` lets `From` hand `To` a task outside any task ([ADR 0104](../decisions/0104-task-routes-on-agent-cards.md)). `GET /api/agents` and the page show both.
- `agents/<id>/rules/*.pl`: an agent's own `restrict(Action, Decision, Name)` clauses, in the module `agent:<id>`. After `decide_rule/4`, the strictest answer replaces the decision when it is stricter, shown as `<id>:<Name>`; they never loosen one ([ADR 0083](../decisions/0083-agent-rules-restrict-only.md)).
- `rules/limits.pl`: `max_hops` (how far a message chain may go from the human's message) and `max_thread_turns` (turns per thread). A ping-pong between agents stops with `denied by hop_limit` or `denied by turn_limit`.
- Delegation guards for tasks: depth 3, no cycles, 4 open tasks per caller ([ADR 0092](../decisions/0092-four-open-tasks.md)), and budgets split down the chain ([ADR 0067](../decisions/0067-delegation-guards.md)).
- **Teams.** A lead's `create_task` to a member of its own team is named `team_routes/2`. It sits after every delegation guard and `accepts_tasks/2`, so it allows nothing the member did not already accept; it only names the routing in the log. The lead's own `restrict/3` still tightens it ([Teams](teams.md), [ADR 0096](../decisions/0096-teams.md)).
- **Tainted threads.** In a thread that holds an outside event (a webhook or schedule), a Claude agent's Bash command or edit, or a send to a Claude agent, that the rules would allow needs your approval instead (`needs approval by tainted_thread`, [ADR 0039](../decisions/0039-tainted-threads.md)).

Edit a file and the next decision uses it, no restart. If the rules do not load (a syntax error, say), the gate fails closed: every action is denied with `rules_error`, the error prints once in the `serve`/`run` output, and queued messages wait. Fix the file and decisions go back to normal.

Agents are not meant to edit `rules/` or their own `agents/<id>/rules/`: native agents have no file tools, and Claude agents' edit tools work only inside their worktree. A `bash:` prefix that runs code (such as `node`) could still write elsewhere, so keep those lists short.

## Approvals

When a rule answers `ask`, the action does not run: the agent is told it needs approval and ends its turn, and the request waits for you ([ADR 0037](../decisions/0037-approvals-grants.md)).

```sh
pnpm cli approvals                         # pending requests with their ids
pnpm cli approve 1a2b3c4d                  # the agent gets "Approved: ... Retry it now."
pnpm cli reject 1a2b3c4d --reason "not now"
```

Approving lets that exact action through once (`allowed by approved` in `log`); the same action later asks again. `log` marks a waiting action with `?`. The page shows approvals under **Needs you** and at the end of their thread. The API: `GET /api/approvals`, `POST /api/approvals/<id>` with `{ "approve": true }`.

## Questions

Any agent can ask you something with the `ask_human` tool, with up to six options or none for a free answer ([ADR 0055](../decisions/0055-questions-to-the-human.md)). It ends its turn; your answer reaches it as a message in the same thread, and it goes on from there.

```sh
pnpm cli questions                         # pending questions with their ids and options
pnpm cli answer 5e6f7a8b "Python"          # an exact option is chosen; other text is a free answer
```

If you are talking to an outside Claude session, it can relay your answer with `answer_question`. That only proposes it: the question card shows "Proposed by external:<name>: …" and the answer reaches the agent when you click **Confirm** on the page. Nobody else can answer or confirm for you, and `reply_task` on a task that waits on a question says so ([ADR 0144](../decisions/0144-relayed-answers-human-confirms.md)).

For a session you use as your own hands, skip the click: run `pnpm cli external trust-answers <name>` once (and `pnpm cli external untrust-answers <name>` to revoke it; `external list` shows `trusts answers`). From then on its `answer_question` reaches the agent at once, ending `(relayed by external:<name>, trusted by the human setting)`, and the question keeps the proposal as the record with `answered_by: relayed`. The trust is per caller id, with no wildcard; only the CLI sets it; `external remove` then `add` clears it. The scope check and the bad-option check still apply ([ADR 0146](../decisions/0146-trusted-relayed-answers.md)).

`log` shows a question as `? human`. The API: `GET /api/questions`, `POST /api/questions/<id>` with `{ "choices": ["Python"] }`, `{ "text": "..." }` or both.

Answering "Approve" to a question grants nothing: only rules and approvals decide what an agent may do.
