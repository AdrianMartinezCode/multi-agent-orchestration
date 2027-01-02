# Teams

A **team** groups agents under a lead. What is addressed to the team comes to its lead, and the lead hands each step to a member with `create_task` ([ADR 0096](../decisions/0096-teams.md)). A team is an address plus facts: there is no new runtime, queue or shared board. The queue, tasks and the gate work as they did.

The shipped teams are `dev` (lead `lead`: `scout`, `architect`, `builder`, `reviewer`, `debugger`, `planner`, `verifier`), `ml` (lead `ml-planner`: `data-generator`, `data-curator`, `ml-engineer`, `model-evaluator`), `ui` (lead `ui-lead`: `ux-evaluator`, `ui-designer`; it hands approved designs to `builder` across teams, [ADR 0101](../decisions/0101-ui-quality-team.md)), `evals` (lead `eval-lead`: `eval-designer`, `eval-auditor`, `eval-judge`; it reviews how the other agents and teams are doing and asks the human once for a batch of proposals, [evals guide](evals.md#evals-team)), `onboarding` (lead `onboarding-lead`: `onboard-researcher`, `advocate`; it [sets up a project plugin](plugins.md#asking-the-onboarding-lead) for a repo) and `bughunt` (lead `bughunt-lead`: `bug-crawler`; it [hunts the bugs of a repo](#hunting-the-bugs-of-a-repo)). `ops`, `researcher`, `feedback` and `eval-labeller` are in no team.

A team may name workflows with `workflows: [names]` in `team.md`: these are the shapes recommended to its lead ([guide](workflows.md)). Team `dev` runs `quick-change`, `dev-change` and `verify-change`; team `evals` runs `eval-review` and `eval-investigate`; team `onboarding` runs `onboard-repo`; team `bughunt` runs `bug-hunt`.

## Hunting the bugs of a repo

Give `team:bughunt` a task with the repo as its workspace (a git repo with at least one commit, under `~`), and say the scope, the budget and whether to fix what is found ([ADR 0199](../decisions/0199-bug-hunt-team.md)). It has had one real find-only hunt and one real fix run ([first runs](../plan/bug-hunt/first-run.md)).

Find only, from an outside session:

```
create_task("team:bughunt",
  "Hunt the bugs of the import and export code. Budget $15. Find only, fix nothing. This repo is private.",
  workspace: "/home/you/code/shop")
```

Find and fix:

```
create_task("team:bughunt",
  "Hunt the bugs of the whole repo. Budget $30 to find and $15 to fix. Fix all critical and major bugs. The app already runs at http://127.0.0.1:5173/.",
  workspace: "/home/you/code/shop")
```

Always say "find only" or what to fix. A task that says neither waits at `rank` for your answer, with no time limit, and holds up the next hunt, since the lead takes one task at a time.

Say in the task what the lead cannot guess: that the repo is private (it counts as public otherwise, and a public repo's commits and records say nothing about an open security hole), the URL of a running page, and the log files it may read.

**What comes back.** The final answer is the report: the bugs ranked as critical, major and minor, what was not covered or not run, and the cost. After fixes it also names a local branch and the command that merges it. Merging is yours: the team pushes nothing, and your checkout is not edited. If you switch on the worktree sweep (`serve --sweep-worktrees`), it may later push a hunt's commits and open a draft PR for them, but only on a repository GitHub confirms is private; on any other it keeps them local. The full list, with each bug's place, trigger and proof, is `bughunt/<task id>/bugs.md` in the lead's worktree under `data/worktrees/`. To fix more later, or to go on after a hunt that stopped short, send a new task with the same workspace: `Continue <run folder> from <step>, budget $<n>[, fix: <ids>]`. The step is `crawl`, `validate`, `rank` or `fix`, the budget is a new one, and the run folder is the absolute path of the old `bughunt/<task id>/`, for example "Continue /path/to/bughunt/t_1a2b from fix, budget $15, fix: B-01, B-04". The report of a hunt that stopped short ends with this text filled in. Before `fix` the hunt keeps its old base commit, and at `fix` it takes the current one.

**What it asks.** At most two questions: the scope and budget, when the task leaves one of them out, and which bugs to fix, when the task does not say. What a hunt costs and where it stops short is in the [workflows guide](workflows.md#bug-hunt).

## `agentbus/teams/<id>/team.md`

A folder under `agentbus/teams/`, next to `agentbus/agents/`, re-read every time it is used, so an edit applies on the next turn.

```markdown
---
name: Software development
description: Takes a code change from request to a reviewed branch. Use to hand off a whole change in a repo.
lead: lead
members: [scout, architect, builder, reviewer, debugger]
---
The charter: how the lead should route. Shown to the lead every turn.
```

| Field | Meaning |
| --- | --- |
| `name` | Display name. |
| `description` | One line: what the team does, then when to use it. `list_agents` shows it to outside sessions. |
| `lead` | An agent id. |
| `members` | Agent ids. |
| `eval_profile` | Optional. The eval profile that scores the team: a file `agentbus/evals/profiles/<name>.md`; default `team`. Its cases are `agentbus/teams/<id>/evals/<suite>/<case>.md`, with suites `regression` and `capability`; held-out cases live in `<data>/evals-holdout/team:<id>/` ([guide](evals.md), [ADR 0162](../decisions/0162-evals.md), [ADR 0167](../decisions/0167-evals-holdout-outside-checkout.md)). |
| body | The charter. |

The load rules:

- The folder name is the team id: lowercase letters, digits, `-` or `_`.
- An agent is in **one team at most**; `agent.md` has no team field. The lead counts as a member, listed once and first.
- Ids are plain and must be folders in `agentbus/agents/`. A listed agent twice, an unknown agent or an agent already in another team is an error for that team only. A broken team is left out, and the others still load.
- **Every agent a broken `team.md` names is denied everything** (`rules_error/0`) until the file is fixed, so a member it names does not work without the team's rules ([ADR 0195](../decisions/0195-broken-teams-saved-tokens-mockups-curl.md)). An agent that a team that loads already has is never held: it keeps that team's rules. A misspelled member name is not an agent's, so it holds nobody. The names are the words in its frontmatter (the whole file when the block is not closed) that are agents, leaving out `name`, `description`, `workflows` and `rules`. A file that names none, or whose frontmatter is not closed, also holds every agent of the same project (core, or that plugin) that is in no team that loads. A held agent's messages stay queued, with no attempt used, while the other agents run. Fix the file from `pnpm cli teams`, which shows the error; you are never denied.

## Addressing a team

`team:<id>` goes wherever an agent id does: a human post, `pnpm cli send`, `create_task` and `send_message` from an agent, `create_task` from an outside session. It becomes the team's lead before the gate looks at anything, and the message or task keeps the team it came in on. The result comes back from the lead. See [Tasks and outside sessions](tasks-and-orchestrators.md#addressing-a-team).

## What the lead and the members see

Every turn, whatever the runner (`native`, `claude-cli`, `claude-sdk`), the instructions get a team block after `## Runtime`, built from the files when the agent is loaded.

The lead gets its team's name and address, the charter and each other member with its `description`:

```
## Your team: Software development (team:dev)
You lead this team: what is addressed to `team:dev` comes to you. Hand each step to a member with create_task.

<charter>

Members:
- `scout`: Answers a question about a codebase …
```

A member gets one line: `You are in Software development (team:dev); its lead is lead.` A member with no description is listed by id only. So a lead's prompt should not list its members: a new member joins by an edit to `team.md` ([adding an agent](adding-an-agent.md#joining-a-team)), and a Claude session in progress sees the new text through the usual "instructions changed" path.

## On the CLI

`pnpm cli teams` lists each team with its lead, members and description, each broken team file with its error, and the agents in no team. A broken team file does not change the exit code: the command only reports. `--json` prints the same as `{ teams, errors, noTeam }` for scripts.

## Rules

Facts from the team files: `team/1`, `team_lead/2`, `team_member/2`, and `addressed_team/1` when the action came in as `team:<id>`. One rule uses them: **`team_routes/2`**, a lead's `create_task` to a member of its own team. It comes after every delegation guard (depth, cycles, open tasks, budget) and after `accepts_tasks/2`, so it allows nothing the member did not already accept. A member that does not list the lead in `accepts_tasks_from` is still denied by `accepts_tasks/2`. The lead's own `restrict/3` rules still tighten, and a tainted thread still turns a risky allow into an ask. `agentbus/agents/lead/rules/flow.pl` keeps stopping `lead` from tasking `scout` and `debugger`. See [Rules, approvals and questions](rules-and-approvals.md).

### Team rules

`agentbus/teams/<id>/rules/*.pl` hold rules for every member of the team, in the module `team:<id>` ([ADR 0147](../decisions/0147-rules-by-feature-team-agent.md), [ADR 0148](../decisions/0148-layered-rule-strengths.md)). They use the same clauses as an agent's file (`uses(Rule)`, `uses(Rule, Strength)`, `restrict/3`, `rule/4`) and show as `team:<id>:<name>`. The team level sits between the core and the agent: the agent's own rules resolve after the team's.

- **Say it once for the team.** `uses(no_verify_skip)` in the team's folder replaces one line per member. Give it the strength `firm` (`uses(no_verify_skip, firm)`) to make it hold for the whole team: a member's own `rule/4` can then not loosen it, while a member may still tighten it. Teams `dev` and `ml` do this for `no_verify_skip` (`agentbus/teams/<id>/rules/commits.pl`), so their members' decisions are named `team:<id>:no_verify_skip`.
- **A team can loosen too, with `rule/4`.** `rule(Action, allow, default, Name)` lets every member do what the core denies by default, shown `team:<id>:<Name>[loosens:<rule>]`. It never loosens an `invariant` core rule (secrets, limits) or a `firm` one (compound shell commands, edits outside the workspace, a receiver's consent), and a member's own `restrict/3` still tightens it. No shipped team has one.
- **`invariant` here is for deny only.** An `invariant` allow or ask in a team file is a `rules_error`, so a team can never stop its members from tightening.
- **A broken file** (a syntax error, an unknown library rule or strength) makes every decision of every member `rules_error/0` until it is fixed; other teams are not affected. Edits apply on the next decision.

## `list_agents`

An outside session gets `{ agents, teams }`. Each agent entry has `team` and `teamRole` (`lead` or `member`) when it is in a team. Each team entry is `{ id, name, description, lead, members, acceptsTasks }`, where `acceptsTasks` says whether the lead takes tasks from this caller. Hand a team a whole piece of work that fits its description; hand an agent one narrow job.
