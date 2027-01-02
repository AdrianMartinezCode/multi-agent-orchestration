// The help of `pnpm cli`, with the lines the features add.
import { adapterRegistry } from "../../../features/adapter-registry.ts";

/** The features' command lines, each on its own line; empty when none. */
function featureUsage() {
  return [...adapterRegistry.cli.values()]
    .map((c) => `\n  ${c.usage}`)
    .join("");
}

/** The usage text; a function, so the registry is read on use, not at load (ADR 0130). */
export function usage(): string {
  return `usage: pnpm cli <command> [options]

commands:
  send <agent|team:id> "<body>" [--thread <id>]
                                          enqueue a message from the human (team: its lead gets it)
  run [--once] [--parallel <n>]           run agent turns (--once: until idle)
  log [--thread <id>] [--limit <n>]       show messages and gate decisions
  serve [--port <n>] [--parallel <n>]     agent loop + local web server (default port 7777)
        [--url-file <path>]               also write the page URL (with its token) to a file
        [--no-auth]                       no token for the page and API from this machine
        [--claude-bin <path>]             run Claude agents with another binary (page demos)
        [--worktrees <dir>]               where Claude agents' worktrees go (default data/worktrees)
        [--sweep-worktrees]               sweep worktrees at start and hourly: removes worktrees and
                                          branches, pushes and opens draft pull requests
  models                                  providers, models, chains, routers and what each agent uses
  teams [--json]                          teams (lead, members), broken team files, agents in no team${featureUsage()}
  gate explain <agent> '<term>'           evaluate an action against the current rules, read-only
       [--fact <f>]… [--json]             (--fact: a decision fact such as tainted or thread_hops(3))
  gate trace <decision-id> [--json]       the stored proof of a gate decision, as layers and a tree
  cancel <thread>                         stop a thread: its queued and running messages never commit
  external add|list|remove [<name>]       outside Claude sessions that hand agents tasks
           [--port <n>] [--save]          (add prints the token and the claude mcp add command;
                                          --save writes it to data/externals/<name>.token instead)
  external grant|revoke <name>            let it approve and reject actions in its own tasks
           [add ... --can-approve]        (or grant it while adding)
  external trust-answers|untrust-answers <name>
                                          let its relayed answers to questions reach the agent at
                                          once, with no Confirm on the page (ADR 0146)
  external hook <name> [--port <n>]       print the Stop hook that wakes a Claude session on
                                          notices of what it follows (for ~/.claude/settings.json)
  wait-notices <name> [--port <n>]        that hook's command: wait for this session's notices,
                                          print them to stderr and exit 2 (reads the hook's stdin)
  mcp-stdio <name> [--port <n>]           the task tools over stdio as external:<name>, for
                                          Claude Desktop (reads data/externals/<name>.token)
  worktrees [--json]                      what the worktree and branch sweep would do now
  worktrees --prune                       run one sweep now (refuses while the server runs)
  worktrees --report                      print what the last sweep did
  worktrees --restore <name>              put back a branch a sweep removed (kept 30 days)

options:
  --db <path>       SQLite file (default data/agents.db)
  --agents <dir>    agent folders (default agentbus/agents/)
  --parallel <n>    turns running at once, never two of one instance (default 4)
  --stall-minutes <n>
                    for run and serve: a task whose message waits unclaimed or runs without
                    progress this long is resumed once, then failed (default 20, 0 = off)
  --run-approval-usd <n>
                    for run and serve: a workflow run above this needs an approval (default 10)
  --workflow-tool <ids, * or none>
                    for run and serve: only these agents are offered the workflow tool (default *)
  --channel-tool <ids, * or none>
                    for run and serve: these agents are offered the channel tool (default none)
  --trace-max-mb <n>, --trace-max-days <n>
                    how much of the gate's decision traces to keep, by size or age,
                    whichever is reached first (default 200 MB, 30 days; audit rows stay)
  --models <path>   models, chains and routers (default config/models.json next to
                    the agents folder)
  --memory <dir>    for run, serve and memory: where agents' notes live (default data/memory)
  --since <time>    for evals scorecard: only tasks created since an ISO date or Nd (7d = a week)
  --suite <s>, --trials <k>, --budget <usd>
                    for evals run: regression (default), capability or holdout; trials per case
                    instead of each case's own; the most the run may spend (default 5)
  --rubric <r>      for evals calibration: only that rubric's judges`;
}
