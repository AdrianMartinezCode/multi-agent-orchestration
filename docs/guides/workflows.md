# Workflows

A workflow is a graph of steps that the server runs. The **shape** is the template and a **run** is one execution of it. Both are stored in the database. Why: [ADR 0221](../decisions/0221-workflow-graphs.md). The exact rules are in [semantics](../plan/workflow-graphs/semantics.md), and everything a graph can hold is in the [design](../plan/workflow-graphs/design.md).

## Shapes

A shape has a name, a title, a description, `when_to_use` and `not_for`, and a graph: a start, steps (`nodes`), the ways between them (`edges`) and its ends. A step is the work of an agent, of a person, or of whoever runs the shape (`$owner`). It may also be another shape, or the same work for each item of a list. Every loop has a limit, which is checked before the shape is stored.

| | Ephemeral | Persistent |
|---|---|---|
| How it starts | The default for a shape that an agent draws | An agent asks for it, or a person imports it |
| How long it lasts | Until the top task of its task tree ends. Then it expires | Until someone archives it |

Nothing is deleted. A change is a new version, old versions stay, and an expired shape and its runs can still be read.

**Scope** says who sees a persistent shape: `global`, one project, or one plugin. An agent writes persistent shapes in its own project. Anything wider asks the human.

## Running one

Agents have one tool for all of this, `workflow`. Its `action` is one of:

| Action | What it does |
|---|---|
| `help` | Explains the tool, or how to draw a graph |
| `list`, `get` | Finds a shape and reads it |
| `check`, `define`, `persist` | Checks a graph, stores it, and keeps an ephemeral shape |
| `start` | Starts a run of a stored shape, of a changed one, or of a new graph |
| `status` | Shows a run, or one step of it |
| `decide`, `revise`, `cancel` | Decides on a step that waits, changes an open run, or ends it |

The agent that starts a run owns it. The server gives each step to its agent as a subtask and follows the graph. It wakes the owner when a step needs judgement, and at the end. An agent ends its step with the tool `finish_node`, which names the outcome. The next step depends on that outcome. The owner's task stays open while the run is.

A run has one budget for all its steps. Above $10 the human approves it first. The gate's rules for the tool are in `agentbus/rules/features/workflows.pl`.

Every agent has the tool. `pnpm cli serve --workflow-tool <ids, * or none>` (also for `run`) offers it to fewer. The skills `running-workflows` and `defining-workflow-shapes` in `agentbus/shared/skills/` teach agents the rest.

## Recommending shapes

```yaml
workflows: [quick-change, dev-change]   # in agent.md (any runner) or team.md
```

These names are the shapes recommended to the agent, or to the lead of the team. They come first when the agent lists shapes. They are advice: an agent may start any shape that it can see. In a plugin, a name may be written with or without the plugin's prefix.

A name that no shape has never stops an agent. `pnpm cli workflows` and the page's route list it under `unresolved`.

## The default shapes

The shapes that come with this server are files in `src/features/workflows/defaults/`. The server copies them into the store when it starts, and only the store is read to run one.

| Shape | For |
|---|---|
| `quick-change` | A small code change: build, review, one fix |
| `dev-change` | A change that needs a spec and your approval first |
| `verify-change` | Build and check until the checks pass, at most 3 times. Then a person decides |
| `bug-hunt`, with `bug-hunt-package` inside | [Below](#bug-hunt) |
| `onboard-repo` | A project plugin for a repo that has none |
| `eval-review`, `eval-investigate` | The weekly review of the evals, and one report about an agent |
| `server-health` | A check of this server, by `ops` |
| `step-scout`, `step-research`, `step-spec`, `step-build`, `step-review`, `step-debug`, `step-ui-check` | One step each, to nest in a graph or to copy from |

They are on at first. `pnpm cli shapes defaults` shows each one, and `pnpm cli shapes defaults on|off [<name>]` switches all of them, or one.

## Shapes of a plugin

A plugin brings its own shapes in `.agentbus/workflows/`, as `<name>.json` or as the older folder of markdown. Shape `change` of plugin `audio` is stored as `audio.change`. See [Plugins](plugins.md#workflows).

## Bug hunt

`bug-hunt` is run by `bughunt-lead` of team `bughunt`. It maps the repo, crawls its areas, proves and judges what was found, and ranks it. When asked, it then fixes the picked bugs in packages, checks them and reports. A find-only hunt ends after the ranking. [How to ask for one](teams.md#hunting-the-bugs-of-a-repo), with an example of each kind, is in the teams guide; why it is built this way is [ADR 0199](../decisions/0199-bug-hunt-team.md). What the first runs showed, before the hunt was a shape, is in [first runs](../plan/bug-hunt/first-run.md).

**It asks** for the scope and budget in `scope` and for the bugs to fix in `rank`, each only when the task does not say. Say "find only" or what to fix: a hunt waiting at `rank` holds up the next one. **It returns** a ranked, validated bug list, and after fixes a local branch to merge.

**What it costs.** These are estimates, to agree as the task's budget:

| Size | Areas | Find | Fix |
|---|---|---|---|
| Small | 1 to 3 | $15 | $15, at most 2 packages of fixes |
| Medium | 4 to 6 | $30 | $24, at most 3 packages; $15 of it in the same task |
| Large | 7 or 8 | $45 | $30, at most 4 packages, in a second task |

Find plus fix in one task is at most $45: a medium hunt fixes what fits below that and leaves the rest to a follow-up task. The run stops when its budget is used up, and a hunt has $45 unless its start says otherwise. The lead also stops it at 20 subtasks, which a medium hunt at its maximums would pass: the lead fixes what fits and ends the report with the follow-up task. A repo with more than 8 areas needs a second hunt.

**Limits.**

- **Hunt only repos you trust.** A hunt runs the repo's own install scripts and tests on this machine.
- Tests run for Node (pnpm and npm), Python, Go, Cargo and `make test`. In another language findings are confirmed by reading the code, the report says so, and nothing is fixed.
- Node dependencies install with `pnpm install --frozen-lockfile` or `npm ci`, so the repo needs the matching lockfile.
- A Python repo works best with `uv` (`uv run pytest`). Without it only `builder` may install packages, so when its dependencies are not already on the machine the tests cannot run: findings are confirmed by reading the code and nothing is fixed.
- Tests that already fail are listed to the agents that fix and check, and do not count against a fix.
- A commit hook is never skipped. A hook that runs the tests refuses every fix while a test already fails, unless that test is one of the bugs picked: the fixes then stay uncommitted in the builder's worktree, and the report says where.
- The page of another repo is opened with `npm run dev`, `npm start` or a URL the task gives. Otherwise its UI is read as source and reported as not opened. npm refuses a repo whose `package.json` requires another package manager in `devEngines`: give a URL.
- The hunt covers the last commit, not uncommitted work.
- It leaves worktrees and branches behind. `pnpm cli worktrees` shows what a [sweep](claude-code-agents.md#sweeping-worktrees-and-branches) would do with them, without changing anything. A sweep also pushes an unpushed fix branch and opens a draft pull request for it, once its grace period has passed.

## From the terminal

`pnpm cli shapes …` opens the database itself and may be used while the server runs. `<ref>` is an id, or a name that fits one shape; `global:<name>` means the global one.

| Command | What it does |
|---|---|
| `shapes list [--all]` | The active shapes, or all |
| `shapes show <ref> [--version <n>]` | One shape: its texts, versions and graph |
| `shapes export <ref>`, `shapes import <file> [--scope <s>]` | A shape as JSON, out and in. `import <file> --change <ref>` stores its next version |
| `shapes archive <ref>`, `shapes restore <ref>` | Takes a shape out of use, or back in |
| `shapes defaults [on\|off [<name>]]` | The default shapes and their switches |
| `shapes runs [--shape <id>] [--task <id>] [--all]` | The 20 newest runs, `*` on the open ones |
| `shapes use` | How many runs each agent owned: of a stored shape, adapted, drawn; and the persistent shapes it kept |
| `shapes run <id>` | One whole run: every revision, attempt, output and error, nothing cut |
| `shapes decide <run> <step> take\|again\|skip\|end\|fail [<outcome>] [--item <n>] [--outputs <json>]` | Decides on a step that waits. `<outcome>` goes with `take`. Your decision is also the approval that the step may need |
| `shapes revise <run> [--file <graph.json>] [--budget <usd>] [--reason <text>]` | Changes an open run: its whole graph, its budget, or both |
| `shapes cancel-run <id> [--reason <text>]` | Cancels a run and its tasks |

`list`, `show`, `defaults`, `runs`, `use` and `run` take `--json`.

`pnpm cli workflows [--json]` lists workflows by name: how many steps each has, who recommends it, and the recommended names that no shape has.

## Routes

- **Shapes:** `GET /api/workflow-shapes?status=` (`active` by default, `all`), `GET /api/workflow-shapes/:ref?version=`, `GET /api/workflow-shapes/:ref/versions`, `POST /api/workflow-shapes` (`shape`, `scope?`), `PUT /api/workflow-shapes/:ref` (`version`, `shape`), `POST /api/workflow-shapes/:ref/archive` and `/restore`, `GET` and `POST /api/workflow-shapes/defaults` (`on`, `name?`). A refusal is a 400 with `problems: [{at, problem}]`, a stale version a 409.
- **Runs:** `GET /api/workflow-runs?task=&shape=&before=&limit=` (20 by default; `before` is the last run already shown), `GET /api/workflow-runs/:id`, `POST /api/workflow-runs/:id/cancel` (`reason?`), `POST /api/workflow-runs/:id/decide` (`node`, `item?`, `decision`, `on` and `outputs?` with `take`), `POST /api/workflow-runs/:id/revise` (`graph?`, `parameters?`, `budget_usd?`, `reason?`; one of the first three). The types are in `src/contract/runs.ts`. An unknown run is a 404, a refused decision or revision a 400.
- **Live:** `GET /api/events` sends `workflow_run_changed` when a run or one of its steps changed ([fields](../plan/workflow-graphs/w8-proof.md#reads-for-the-new-page)).
- **The page:** the Workflows view reads `GET /api/workflows` and `GET /api/workflows/:name`, which are filled from shapes and runs ([Web page](web-page.md)).

## Old workflows and plans

Workflows used to be folders of markdown that an agent followed by hand ([ADR 0108](../decisions/0108-workflows.md), [0119](../decisions/0119-verification-loop-workflows.md), [0120](../decisions/0120-adaptive-workflows.md)). The folders and their tools are gone. What they left can still be read:

- **Old runs.** A task that belongs to no run, and whose first line is `Workflow: <name>`, keeps its label. It counts as a run of that name in the list of workflows, also when no shape has the name. It shows no steps.
- **Old plans.** `pnpm cli plan <task_id> [--json]` and `GET /api/tasks/:id/plan` show the stored plan of an old adaptive run: its size, approval and reason, each step with its status, and the revisions. They are only read. New runs have no plan: see `pnpm cli shapes run <id>`.
