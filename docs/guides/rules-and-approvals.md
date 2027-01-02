# Rules, approvals and questions

Every action an agent takes (sending a message, a Bash command, an edit, a web fetch, handing a task) asks one gate first. The gate is Prolog, in `agentbus/rules/`, run by SWI-Prolog through swipl-wasm inside the Node process ([ADR 0031](../decisions/0031-prolog-engine.md), [ADR 0034](../decisions/0034-rules-folder-reload-one-gate.md)). Each agent's frontmatter becomes Prolog facts, so a new agent needs no Prolog.

## Rules

- `agentbus/rules/core/gate.pl`: `decide/4`, `decide_rule/4`, the level resolution, `rule_strength/3` and the taint step. `decide_rule/4` lets the human do anything, then tries `feature_rule/5` of each feature in the order of `feature_order/1`, then `default_deny/0`. The first that applies wins and names the rule shown in `log` (`denied by can_message`). A rule may answer `ask` instead of `allow` or `deny` (see Approvals).
- `agentbus/rules/features/<feature>.pl`: the `feature_rule(Feature, Agent, Action, Decision, Rule)` clauses of one feature (messaging, turns, memory, tasks, workflows, feedback, agent_code, questions, tools, capabilities) and their helpers. A new feature file needs its name in `feature_order/1`; a test checks it ([ADR 0147](../decisions/0147-rules-by-feature-team-agent.md)).
- `agentbus/rules/core/reach.pl`: `reachable(From, To)` over `can_message`, and `hands_task(From, To)`, whether `decide/4` lets `From` hand `To` a task outside any task ([ADR 0104](../decisions/0104-task-routes-on-agent-cards.md)). `GET /api/agents` and the page show both.
- `agentbus/rules/lib/*.pl`: helpers (paths, shell words, git, held-out, browser) and the library rules an agent or team declares with `uses(...)` (the table below).
- `agentbus/agents/<id>/rules/*.pl` and `agentbus/teams/<id>/rules/*.pl`: an agent's and a team's own rules, in the modules `agent:<id>` and `team:<id>`. They mostly hold one-line `uses(Rule)` declarations of library rules, and `restrict(Action, Decision, Name)` clauses for what no library rule covers ([ADR 0083](../decisions/0083-agent-rules-restrict-only.md), [ADR 0147](../decisions/0147-rules-by-feature-team-agent.md)). They resolve over the core's answer by strength (next section).
- `agentbus/rules/inventory.json`: every rule, library rule, declaration, fact and limit with its scope and strength; `test/rules-inventory.test.ts` rebuilds it from the engine, so a rule added without it fails. Re-record with `pnpm inventory:record`, then `pnpm format`.
- `agentbus/rules/core/limits.pl`: `max_hops` (how far a message chain may go from the human's message) and `max_thread_turns` (turns per thread). A ping-pong between agents stops with `denied by hop_limit` or `denied by turn_limit`.
- Delegation guards for tasks: depth 3, no cycles, 4 open tasks per caller ([ADR 0092](../decisions/0092-four-open-tasks.md)), and budgets split down the chain ([ADR 0067](../decisions/0067-delegation-guards.md)).
- **Teams.** A lead's `create_task` to a member of its own team is named `team_routes/2`. It sits after every delegation guard and `accepts_tasks/2`, so it allows nothing the member did not already accept; it only names the routing in the log. The lead's own `restrict/3` still tightens it ([Teams](teams.md), [ADR 0096](../decisions/0096-teams.md)).
- **Bash words.** Besides compound commands (`bash_simple`), two core rules hold for every agent ([ADR 0190](../decisions/0190-git-options-and-shell-expansion.md)). `denied by shell_expansion`: the command has an unquoted `{` or a `$` the shell would expand; put the word in single quotes, such as `git show 'HEAD@{1}'`. `denied by git_writes_or_runs`: a git option writes a file or runs a program (`--output`, `--open-files-in-pager` or `-O` of `git grep`, `--ext-diff`, `--textconv`, `--upload-pack`, `--receive-pack`, `--exec`, or `-c`, `--config-env` and `--exec-path` before the subcommand); run the command without it, and attach a value that looks like one (`--grep=--output`).
- **Paths** ([ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)). Every rule on a file judges the path the tool opens: surrounding spaces trimmed, `~` expanded, relative parts and `..` resolved, and, where a symlink leads elsewhere, the real file as well. So a write or a scoped search through a link that leaves the worktree is denied. `denied by path_unresolved`: the path is not certain (blank, `~name`, a `..` that means one folder as text and another through a symlink, or a `..` inside a search glob); name the folder in full.
- **Git reads stay in the repo.** `denied by git_reads_outside`: a path that is absolute (but for `/dev/null`), starts with `~` or has a `..` part, also one a wildcard such as `.?` can expand to. In `git diff`, `blame`, `fetch` and `ls-files` any word may be it, so `git diff -S '/api/'` is denied. In the other subcommands it counts only beside a word that could name a file to read (`-F`, `-t`, `-X`, `-f`, `-O`, `--file`, `--template`, `--pathspec-from-file`, `--exclude-from`, shortened or in a cluster), so a commit message may hold any path. A revision range such as `main..HEAD` or `a...b` is not a path. Name files relative to the worktree.
- **No wildcard in an option's place.** `denied by git_wildcard_option`: a word of a git command has an unquoted `*`, `?` or `[` and the text before it is empty or starts with `-`. Write `git add ./*` or `git add ./*.ts`, not `git add *`. A quoted word, such as a commit message or `--grep='*x'`, is not looked at.
- **Saved caller tokens** (`data/externals`, [ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)). `denied by secret_path` also covers a symlink to them, a `Grep` or `Glob` that would reach them, a Bash command that names them, and a `git grep` or `git diff` with `--no-index` or `--no-exclude-standard`. A plain `Grep` at the repo root works, since `data/` is ignored; so do globs such as `*.ts` or `docs/**`. A glob that could match a token file, such as `**/*`, is denied there: search a folder by its path instead. Folders are compared by device and inode, so another name of one counts, and a `Grep` outside the worktree from a folder with a mount below it (`/`, often `/tmp`) counts as reaching the tokens.
- **The builder's `curl`** takes only `-f`, `-s`, `-S`, `-L`, `-I`, `-O` and their long forms, `-o`/`--output` to a file inside the worktree, `-m`/`--max-time`, `--retry`, and URLs written out with `http://` or `https://` and no `{`, `}`, `[` or `]`, with no `.git` part in a URL when `-O` names the file; anything else is `denied by curl_download_only` ([ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)).
- **Tainted threads.** In a thread that holds a webhook event (a schedule does not count, [ADR 0189](../decisions/0189-schedules-do-not-taint.md)), a Claude agent's Bash command or edit, a send to a Claude agent, or an eval lead's `propose_change` with case changes alone (it would hand `ops` a branch to merge, [ADR 0201](../decisions/0201-approved-eval-cases-land-by-themselves.md)), that the rules would allow needs your approval instead (`needs approval by tainted_thread`, [ADR 0039](../decisions/0039-tainted-threads.md)).

Edit a file and the next decision uses it, no restart. If the rules do not load (a syntax error, say), the gate fails closed: every action is denied with `rules_error`, the error prints once in the `serve`/`run` output, and queued messages wait, while agents whose rules do load keep running. Fix the file and decisions go back to normal. A `team.md` that does not load denies the agents it names, not everyone ([Teams](teams.md), [ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)).

Agents are not meant to edit `agentbus/rules/` or their own `agentbus/agents/<id>/rules/`: native agents have no file tools, and Claude agents' edit tools work only inside their worktree. A `bash:` prefix that runs code (such as `node`) could still write elsewhere, so keep those lists short.

## Layers and strengths

The levels, least to most specific, are the core (the one `decide_rule/4` answer), the agent's team and the agent ([ADR 0148](../decisions/0148-layered-rule-strengths.md)). Every rule has a strength:

- `default`: a more specific level may replace it, tighter or looser.
- `firm`: a more specific level may only make it stricter.
- `invariant`: no level below changes it.

Core strengths are the `rule_strength/3` facts in `agentbus/rules/core/gate.pl`; what they do not list is `default`. `invariant` are `human_any/0` and the denies of `secret_path/1`, `claude_memory_path/1`, `eval_holdout/1`, `human_answers_only/1`, `hop_limit/1`, `turn_limit/1`, `task_budget/1`, `task_depth/1`, `task_cycle/1`, `open_tasks/1` and `capability_denied/2`. `firm` are the denies of `bash_simple/1`, `shell_expansion/1`, `git_writes_or_runs/1`, `edit_in_workspace/2`, `workspace_allowed/2` and `accepts_tasks/2`, and both answers of `amend_memory/4`.

A team or agent file gives its candidates with:

| clause | meaning |
|---|---|
| `restrict(Action, Decision, Name)` | tightens only, strength `default` |
| `uses(Rule)`, `uses(Rule, Strength)` | a library rule, tightens only; the strength sets how far the levels below may go |
| `rule(Action, Decision, Strength, Name)` | the only form that can loosen |

`invariant` is for `deny` only in these files: an `invariant` allow or ask is a `rules_error`, so a team can never stop its members from tightening. An unknown strength, an unknown library rule or an error while a level runs also denies, named `<source>:rules_error`.

How they resolve, team first and then agent, over the core's answer:

1. A level takes its `rule/4` candidates and the tightening ones stricter than the current decision, and drops any looser than what a `firm` rule above fixed. Nothing is taken after an `invariant` rule.
2. It applies the one with the highest strength, then deny over ask over allow, then the first in the file.
3. Taint and grants come after, as ever: a tainted thread turns a risky allow into an ask, a grant turns that ask into an allow, nothing overrides a deny.

Worked examples (a team `t`, a member `m`):

- Core denies `ls` by `bash_allowed/2` (a `default`), and the team has `rule(tool(_, bash(_, ls)), allow, default, allow_ls)`: `allow team:t:allow_ls[loosens:bash_allowed/2]`. The marker names what was loosened (`loosenedRule` in `src/core/gate/domain/model/gate-result.ts` parses it).
- Core allows a read, and the team has `restrict(tool('Read', _), deny, no_read)`: `deny team:t:no_read`.
- The team has `uses(no_verify_skip, firm)` and the agent `rule(tool(_, bash(_, _)), allow, default, yolo)`: `git commit --no-verify` is still `deny team:t:no_verify_skip`, because the agent would loosen a `firm` rule.
- A compound command stays `deny bash_simple/1` whatever a team or agent allows, and a secret path stays `deny secret_path/1`.
- The team has a `default` deny and the agent a `default` allow on one action: the agent wins, `allow m:<name>[loosens:team:t:<name>]`. At the same level a deny beats an ask beats an allow.
- A `firm` allow at the team and a `restrict(...deny...)` at the agent: the agent's deny wins, because tightening from below always passes a `firm` rule.

No shipped file has a `rule/4`; `git grep "rule("` over `agentbus/agents/` and `agentbus/teams/` finds every possible loosening, and each one deserves a review.

### Library rules

| declaration | what it does | used by |
|---|---|---|
| `edit_only(Name, Subs)` | edits only under `<workspace><Sub>` | architect, ml-planner, researcher, ui-designer, ux-evaluator, the four ML agents |
| `edit_except(Name, Subs)` | edits anywhere in the workspace except under `<workspace><Sub>` | none yet (plugin agents) |
| `no_edit(Name)` | no edits | reviewer, scout, verifier, planner, ops, feedback, lead, ui-lead |
| `no_delegation` | no `create_task` | builder, debugger, the four ML agents, researcher, reviewer, scout, verifier, planner, ui-designer, ux-evaluator |
| `no_workflows` | no `workflow` tool call | none yet |
| `no_channel` | no `channel` tool call: neither reads nor posts | none yet |
| `no_channel_posts` | reads channels, posts and replies nothing | none yet |
| `delegate_only(Name, List)` | tasks only for `List` | architect, feedback, ops |
| `delegate_team_or(Name, Cross)` | a team lead tasks the other members of its team and `Cross` | lead, ui-lead, ml-planner |
| `no_verify_skip` | no `git commit --no-verify`, `--no-v…` (git's shorter spellings) or `-n`, read word by word with quotes removed: every word starting `--no-v` is denied, values included (`git commit -m "--no-verify"` is denied); `-n` is read only in flags, and the values of `-m`, `--message`, `-F`, `--file`, `-C`, `-c` and `-t` are skipped | teams `dev` and `ml`, `firm` (`agentbus/teams/<id>/rules/commits.pl`): builder, debugger and the ML agents that commit show it as `team:<id>:no_verify_skip`; `eval-designer` and `onboarding-lead` declare it themselves. It also denies `git merge --no-verify` (`-n` there only hides the stat) |
| `no_heldout`, `search_scope` | the held-out folder is not read, searched or run | data-curator, data-generator, ml-engineer, ml-planner, researcher, reviewer |
| `heldout_ask` | reading held-out asks (`heldout_needs_approval`) | model-evaluator |
| `local_pages(Name)`, `local_pages_and_mockups(Name)` | browser pages: `localhost` or `127.0.0.1` only, as the whole host (a port and a path may follow, user info may not), and, for the second, `.html` mockups under the agent's own `runs/` (`file://<working folder>/runs/…`, no query, fragment, `..`, `%`, backslash or control character). The gate judges only the URL opened, not what the page loads ([ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)) | ux-evaluator, ui-designer |

The rule name in the declaration is the name in `log`, so `uses(no_edit(read_only))` shows `<agent>:read_only`.

## Decision traces

A trace is the proof of one gate decision: which clauses of `decide/4` were tried, which matched, where a cut pruned, and what each of the five layers did ([ADR 0153](../decisions/0153-gate-decision-traces.md), the design in [docs/design/gate-view](../design/gate-view/SPEC.md)). A meta-interpreter records it after the plain answer is known and checks it against that answer; a trace that throws or differs is dropped and logged (`gate: trace_error`, `gate: trace_invalid`) and never changes the decision. The rules and the facts decide; the trace is evidence.

The page's **Gate** view shows all of it: the decisions, each trace as layer steps and a proof tree, the setting, explain and the rules browser ([The web page](web-page.md)).

![The Gate view: a builder command denied by the agent's own cp_in_worktree rule, its five layers and the proof tree](../images/gate.png)

**What is stored.** Always, with every audit row: the action as a `writeq` term (`action_term`), the decision facts (`facts_json`), the answer of step 1 (`base_decision`, `base_rule`), the `layer` that made the final answer (`decide_rule`, `team`, `agent`, `taint`, `grant` or `error`), the rules version (a sha256 over the consulted rule files) and, once per version, the hash of each file. That is enough to re-evaluate any decision, with the trace on or off. Per mode, the trace itself: gzipped JSON in `gate_traces`, linked from the row by `trace_id`; reads return it decompressed.

**Setting.** `off` keeps no traces, `non_allow` (the default) keeps those of asks and denials, `all` keeps every one; per agent overrides the default. The setting is read on each decision, so a change applies to the next one.

```sh
curl -s localhost:7777/api/settings/gate-traces                       # { default, agents, stats }
curl -s -X PUT localhost:7777/api/settings/gate-traces \
  -H 'content-type: application/json' \
  -d '{"default":"non_allow","agents":{"builder":"all"}}'             # agents must exist; both fields required
```

**Retention.** Traces only: when the compressed traces total more than 200 MB, or are older than 30 days, the oldest are deleted and their audit rows lose the `trace_id`. The audit rows stay. Change it with `serve --trace-max-mb <n> --trace-max-days <n>`. `stats` in the settings reply shows `tracesBytes`, `traces`, `maxBytes` and `maxDays`.

**Steps keep the decision only.** A tool step of a turn (and the live `tool_result` event) stores the gate's `decision` and `rule`, never the facts, layers or trace. The detail lives in the audit row and in `gate_traces`, so under the retention above: once a trace is pruned, no step has it either. Read a decision's proof with `GET /api/gate/decisions/<id>/trace` or `pnpm cli gate trace <id>`, not from the step ([ADR 0177](../decisions/0177-gate-detail-out-of-turn-steps.md)).

**One-time compaction.** A database from before ADR 0177 has the detail in old steps (a 2.6 GB file in one case). `serve` strips it at its first start after the upgrade, once it holds the one-server lock for the database and before it recovers claims, then runs `VACUUM`, and logs to stderr:

```
steps repair: stripping decision.detail from tool_call steps, 78199 steps, 2498.1 MB on disk
steps repair: batch 20, 0 steps stripped
steps repair: 16172 steps stripped, running VACUUM
steps repair: done in 15.6 s, 2498.1 MB before, 252.2 MB after
```

The size figures are binary megabytes. `serve` does not accept connections until it is done (15.6 s on the 2.6 GB copy in the first measurement, 73 s on a loaded machine), and a `serve` that exits because another server holds the lock does not repair. The `VACUUM` needs free disk of about the size of the data it keeps. If the database is busy the log says `VACUUM postponed: <reason>` and the next start finishes it. If no step carries a detail the log says `steps repair: no step carries a detail, nothing to reclaim`. The repair runs only in `serve`: a CLI command that opens the database leaves old steps alone, so the file shrinks at the next `serve` start. It never runs again once done (the settings row `steps-repair`).

**Slow requests.** The server logs `slow request: GET /api/agents/builder 1234 ms 2 MB` (method, path, time, and the size when the response has a length) for any request that took over one second. Event streams, `/mcp/external` and `/external/notices` wait on purpose and are not logged. The time is the handler's own, on one event loop: a request that waited behind another one's blocking read is not timed for that wait, so a missing line does not prove the route was fast.

**Endpoints** (the same token or page-origin rules as the rest of the API; only the `PUT` writes):

| Endpoint | Gives |
|---|---|
| `GET /api/gate/decisions?agent=&thread=&decision=ask,deny&rule=&layer=&before=<id>&limit=50` | `{ decisions, next? }`, newest first |
| `GET /api/gate/decisions/<id>` | one decision with `base`, `layer`, `facts`, `rulesVersion`, `traced` |
| `GET /api/gate/decisions/<id>/trace` | the trace, or 404 `{ error: "not_recorded", recordingMode }` |
| `POST /api/gate/decisions/<id>/reevaluate` | the stored action and facts against the current rules: the answer, the new trace and `reEvaluation` (files changed, same result or not) |
| `POST /api/gate/explain` `{ agent, action, facts?, agentFacts?: { add?, remove? }, tainted?, granted? }` | the answer and trace for an action term you type |
| `POST /api/gate/matrix` `{ agents?, actions: [{ label, term }], tainted, granted }` | one answer per agent and action, at most 50 × 40 |
| `GET /api/gate/rules`, `GET /api/gate/rules/<entity>` | the rule files as `core`, `lib`, `feature:<f>`, `team:<id>`, `agent:<id>` with clauses, restrictions and facts |
| `GET /api/gate/rules/affected?rule=<name>` or `?pred=<name/arity>` | the agents a rule reaches, and its decisions in the last 7 days |

Explain, re-evaluate and matrix are read-only: they run the same engine in the same synchronous step as a live decision, clear the facts they asserted, and write nothing to the audit or the traces. A re-evaluation is not the original trace, and says so. The action is parsed in Prolog and must be one of the documented action shapes; a syntax error gives 400 `{ error: "syntax", message, column }`, any other term 400 `{ error: "action", message }`, an unknown fact or agent in the body 400 or 404, and a matrix above its cap 400 `{ error: "too_large" }`.

**CLI.**

```sh
pnpm cli gate explain builder "tool('Bash',bash('git push','git push'))" --fact tainted
pnpm cli gate trace 12            # the stored trace of decision 12, or "trace not recorded"
```

Both print the answer, the five layers and the matched path of the proof; `--json` prints the contract JSON, with every branch.

**Reading a trace.** The layer strip is the quick answer: `1 decide_rule/4` is the first rule that applied, `2 team` and `3 agent` are the levels that tightened or loosened it (with the candidates, the floor and the lock in the JSON), `4 taint/6` turns an allowed risky action into an ask in a tainted thread, `5 grant` turns an ask into an allow when you approved that exact action. The last step marked `(changed)` is the `layer` of the decision. The tree below is AND/OR: a `goal` lists the clauses it tried, a `clause` its body goals; a clause that failed shows where (`head` or the goal), a `!` row shows what the cut pruned, and runs of three or more sibling facts fold into one row with a count. Every term is `writeq` text, so it pastes into `swipl`.

**Fail closed.** Only an error of the plain gate (rules that do not load, an agent's or team's rules that fail, an exception in a rule) denies, as `rules_error/0`; the tracer then runs once, best effort, to show where the error was raised. A tracer error never turns an allow into a deny. Past 5,000 nodes the trace stops recording and the rest of the proof runs plain, and the trace says where it was cut (`truncatedAt`).

## Approvals

When a rule answers `ask`, the action does not run: the agent is told it needs approval and ends its turn, and the request waits for you ([ADR 0037](../decisions/0037-approvals-grants.md)).

```sh
pnpm cli approvals                         # pending requests with their ids
pnpm cli approve 1a2b3c4d                  # the agent gets "Approved: ... Retry it now."
pnpm cli reject 1a2b3c4d --reason "not now"
```

Approving lets that exact action through once (`allowed by approved` in `log`); the same action later asks again. When two threads of one agent ask for the same action, each has its own request with its own input, and your decision wakes only that thread ([ADR 0191](../decisions/0191-one-approval-request-per-thread.md)). `log` marks a waiting action with `?`. The page shows approvals under **Needs you** and at the end of their thread. The API: `GET /api/approvals`, `POST /api/approvals/<id>` with `{ "approve": true }`.

**One approval can cover what follows it.** The onboarding lead (once `plugin-onboarder`, [ADR 0165](../decisions/0165-onboarding-team.md); [ADR 0161](../decisions/0161-plugin-onboarder-first-run-fixes.md)) is the one case. Approving its `land_plugin` also covers `register_plugin` for that checkout: when the land succeeds, the task records it, the gate reads it as `task_landed/1`, and the register is allowed (`allowed by register_plugin/1`) with no second request. A register for any other checkout still asks. Your "evaluate now" in its proposal covers its evaluation tasks: a `create_task` from that task to an agent of the plugin it registered is allowed (`task_registered/1`), for the 5 the prompt allows (the gate does not count them, the open-task limit of 4 still applies); a task for another plugin's agent still asks, and for a core agent outside its list it is denied. The facts are per task, so another onboarding starts with none.

## Questions

Any agent can ask you something with the `ask_human` tool, with up to six options or none for a free answer ([ADR 0055](../decisions/0055-questions-to-the-human.md)). It ends its turn; your answer reaches it as a message in the same thread, and it goes on from there.

```sh
pnpm cli questions                         # pending questions with their ids and options
pnpm cli answer 5e6f7a8b "Python"          # an exact option is chosen; other text is a free answer
```

If you are talking to an outside Claude session, it can relay your answer with `answer_question`. That only proposes it: the question card shows "Proposed by external:<name>: …" and the answer reaches the agent when you click **Confirm** on the page. Nobody else can answer or confirm for you, and `reply_task` on a task that waits on a question says so ([ADR 0144](../decisions/0144-relayed-answers-human-confirms.md)).

For a session you use as your own hands, skip the click: run `pnpm cli external trust-answers <name>` once (and `pnpm cli external untrust-answers <name>` to revoke it; `external list` shows `trusts answers`). From then on its `answer_question` reaches the agent at once, ending `(relayed by external:<name>, trusted by the human setting)`, and the question keeps the proposal as the record with `answered_by: relayed`. The trust is per caller id, with no wildcard; only the CLI sets it; `external remove` then `add` clears it. The scope check and the bad-option check still apply ([ADR 0146](../decisions/0146-trusted-relayed-answers.md)). A trusted session is told so, in its question notice and its server instructions, to ask you in the conversation and relay your answer; and if it relays for a question already answered, it is told by whom and when instead of "no pending question" ([ADR 0223](../decisions/0223-trust-aware-relay-guidance.md)). The instructions are read when the session connects, so a trust change reaches them on the next connection.

`log` shows a question as `? human`. The API: `GET /api/questions`, `POST /api/questions/<id>` with `{ "choices": ["Python"] }`, `{ "text": "..." }` or both.

Answering "Approve" to a question grants nothing: only rules and approvals decide what an agent may do.
