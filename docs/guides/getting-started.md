# Getting started

Install MAORCH, connect a model, send the agents a message from the CLI and read what they did. Then pick the next guide from [the docs index](../README.md).

## Requirements

- **Node 24** or newer.
- **pnpm**. If it is not on your PATH, `corepack enable` provides it.
- **Claude Code** installed and logged in (`claude` on the PATH): every agent in `agentbus/agents/` is a Claude agent and runs on your Claude subscription. See [Claude Code agents](claude-code-agents.md).
- Optional, for native agents you add yourself: an [OpenRouter](https://openrouter.ai) API key (the default model is a free one), or [Ollama](https://ollama.com) running locally (the `local` alias uses `qwen3:8b`).

## Install and check

```sh
pnpm install
cp agentbus/config/env.example .env  # add OPENROUTER_API_KEY, or set OLLAMA_BASE_URL
pnpm check                  # typecheck, lint, page build and tests; no model needed
```

For a native agent, check that one real model call works:

```sh
pnpm smoke:model            # or: pnpm smoke:model local
```

## Updating a server from before `agentbus/`

[ADR 0232](../decisions/0232-definitions-under-agentbus.md) moved `agents/`, `teams/`, `shared/`, `rules/`, `config/`, `templates/`, `evals/` and `user/` into `agentbus/`. Take this update by hand, never with the self-update (`apply_update`): the running server reads these folders from its checkout.

1. Stop the server.
2. In its checkout, commit or set aside your own edits to files in those folders, then `git pull`.
3. Move the files git does not track, before you commit anything (`.gitignore` no longer covers their old places):

   ```sh
   [ -f user/USER.md ] && mv -n user/USER.md agentbus/user/USER.md
   [ -f config/events.json ] && mv -n config/events.json agentbus/config/events.json
   for d in agents/*/memory agents/*/knowledge/papers/pdf; do
     [ -d "$d" ] && mkdir -p "agentbus/$(dirname "$d")" && mv -n "$d" "agentbus/$d"
   done
   ```

4. Check what is left with `git status`, and remove the old folders once they hold nothing you want.
5. Change any `--agents` or `--models` you pass to the new paths, then start the server. It refuses an agents folder that does not exist, and for `--agents agents` it names the new path.

`data/` and `.env` stay at the root. A plugin's `.agentbus/` layout does not change.

## First run

Send a message, run the agents until the queue is empty, and read the log. This is a real Claude run (a few cents):

```sh
pnpm cli send scout "Where does a task's first message get its body?"
pnpm cli run --once
pnpm cli log
```

`scout` reads this repo in its own git worktree and ends its turn with a map of `file:line` entry points; the log shows each tool call and the gate's decision. A denied action shows as `denied by <rule>`. For real work, hand the agents tasks from a Claude session instead: see [Tasks and outside sessions](tasks-and-orchestrators.md).

**Addressing a team.** Where an agent id fits, `team:<id>` names a team from `agentbus/teams/` instead: `pnpm cli send team:dev "..."` goes to the team's lead, and the log shows `team:dev (lead)`. The lead's own rules apply, as for a direct send. An unknown team is an error: `unknown team 'x'`.

`run` without `--once` keeps polling until Ctrl-C. Common options:

| Option | On | Meaning |
| --- | --- | --- |
| `--thread <id>` | `send`, `log` | Use or show one thread. |
| `--limit <n>` | `log` | Show the last `n` entries. |
| `--db <path>` | all | Database file (default `data/agents.db`). |
| `--agents <dir>` | all | Agents folder (default `agentbus/agents/`). `serve` and `run` refuse a folder that does not exist. |
| `--parallel <n>` | `run`, `serve` | Turns run at once (default 4). |
| `--models <file>` | `run`, `serve`, `models` | Model catalog (default `config/models.json` next to the agents folder, `agentbus/config/models.json`). |

For the web page instead of the CLI, run `pnpm build:web` once, then `pnpm cli serve`. See [The web page](web-page.md).

## Agents

Each folder under `agentbus/agents/` is an agent:

- `agent.md`: YAML frontmatter (model, who it may message, runner, kind, permissions) and the system prompt below it.
- `SOUL.md`: its stance and voice.
- Optional: `skills/`, `subagents/`, `knowledge/`, `rules/*.pl`, `agent.ts`, `events.json` and `evals/`.

What an agent learns is not in its folder: its notes are in `data/memory/<agent>/` ([Memory](memory.md)).

The files are read again on every turn, so an edit applies on the agent's next turn without a restart. The agents in this repo:

Agents for everyday development, all Claude agents that take tasks in any git repo under your home folder and talk to each other only through tasks ([ADR 0076](../decisions/0076-dev-agent-roster.md), [why these](../research/dev-agents/README.md)):

| Agent | Give it | You get back |
| --- | --- | --- |
| `scout` | a question about a codebase | a map: `file:line` entry points, the flow, files to read, risks |
| `architect` | a feature or change request | a spec: goal, design, files, tests to write, done-when checks |
| `builder` | a spec or a clear change | a branch with tests written first, and the checks it ran |
| `reviewer` | a branch (and base, spec) | `Verdict: pass` or `fail`, then validated correctness findings with `file:line` |
| `verifier` | an artifact (branch, files, output) and criteria | `Verdict: pass`, `fail` or `unknown`, then findings by severity; read-only, used by the workflow `verify-change` ([guide](workflows.md)) |
| `debugger` | a failing test, stack trace, CI log or bug report | the root cause and a fix branch with a reproduction test |
| `lead` | a feature request | the whole flow: spec, your approval, build, review, one fix round; a reviewed branch |
| `researcher` | a question needing outside sources | a cited report |
| `ops` | a question about this system, a stuck or runaway task, a bug or change to it | an answer from the docs and code, tasks cancelled on your confirmation, or the change built by `debugger` or `lead`, merged and applied to the running server ([ADR 0090](../decisions/0090-task-trees-and-ops-agent.md), [ADR 0091](../decisions/0091-ops-ships-and-updates-server.md)) |
| `feedback` | feedback on a finished task's result, through `give_feedback` (not a task of its own) | a note for the rated agent's memory after that agent accepts it (or your approval when it is unsure), a change handed to `debugger` or `lead` after your go-ahead, or a reasoned dismissal, recorded on the feedback ([ADR 0126](../decisions/0126-feedback-on-task-results.md)) |

Only `builder` and `debugger` change code, each on its own branch. Only `builder` and `ops` push, to `claude/` branches ([ADR 0089](../decisions/0089-builder-pushes-claude-branches.md)). Only `ops` merges, and only in this repo: a reviewed branch, when your request lets it, after which it restarts the server on the new code ([ADR 0091](../decisions/0091-ops-ships-and-updates-server.md)). Otherwise you review and merge.

Agents for training ML models ([ADR 0087](../decisions/0087-ml-agent-roster.md), [why these](../research/ml-agents/README.md)), working in a repo's `ml/` folder with artefacts in `~/ml-store/<project>/` and the held-out test set in `~/ml-heldout/<project>/`, which you fill:

| Agent | Give it | You get back |
| --- | --- | --- |
| `ml-planner` | a goal for a model | the whole effort: problem card, your approval at three gates, data, experiments, scores; an experiment log and branches |
| `data-generator` | a data spec | a training data build: id, counts, per-source labels with provenance |
| `data-curator` | a build id | go or no-go: splits by work, leaks, label errors, drift, a data card |
| `ml-engineer` | one experiment and a build | a branch and run ids with dev metrics over 3 seeds |
| `model-evaluator` | a run to score, or a milestone | metrics recomputed with per-book intervals and slices; the test set only with your approval |

Only `model-evaluator` reads the held-out folder, and each read asks you first; the other ML agents and `reviewer` are denied it. `reviewer` has an `ml-leakage` lens for training branches.

Teams that hunt bugs, set up other repos and measure the agents themselves. Send the work to the team; its lead hands out the steps ([Teams](teams.md)):

| Team | Give it | You get back |
| --- | --- | --- |
| `team:bughunt` | a trusted repo as workspace, a scope and a budget | a ranked list of validated bugs and, if you ask, a local branch with the picked ones fixed ([how](teams.md#hunting-the-bugs-of-a-repo)) |
| `team:onboarding` | a repo with no plugin yet | a roster to confirm, then its `.agentbus/` landed and registered ([how](plugins.md#asking-the-onboarding-lead)) |
| `team:evals` | an agent or team to review | failures labelled, new eval cases, and one batch of proposals ([how](evals.md#evals-team)) |
| `team:ui` | a page to audit, a feature to check, feedback or a redesign | validated findings with screenshots, or a design you approve and a checked branch ([ADR 0101](../decisions/0101-ui-quality-team.md)) |

`eval-labeller` is in no team: the server gives it one judged eval item at a time ([Automatic labelling](evals.md#automatic-labelling)).

**Kinds.** `kind: static` (the default) runs one turn of the agent at a time, whatever the thread. `kind: instantiated` runs one instance per thread, so threads run in parallel: a reply reaches the instance already working in that thread, and a new thread starts a new one.

To add your own agent, follow [Adding an agent](adding-an-agent.md).

## Models

`agentbus/config/models.json` is the model catalog ([ADR 0062](../decisions/0062-providers-chains-routers.md)):

- **providers**: OpenAI-compatible endpoints and the environment variable holding each key. OpenRouter and Ollama are built in; Groq, Cerebras and Gemini are configured.
- **models**: aliases such as `default` and `local`, with optional `context` size (shown on the page) and rate `limits`.
- **chains**: fallback lists such as `free`. A chain skips a model whose key is missing, that is cooling down after a rate limit, or that is over its limits, and records every attempt.
- **routers**: pick a chain by task, for example long inputs to a long-context model and code questions to a code model.

An agent's `model:` names an alias, a chain, a router, or an inline list (`[groq-oss, default]`). `pnpm cli models` prints the catalog and what each agent uses.
