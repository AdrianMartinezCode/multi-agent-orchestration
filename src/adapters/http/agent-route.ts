import { readdirSync } from "node:fs";
import type { Hono } from "hono";
import type { AgentDetails } from "../../contract/views.ts";
import type { LiveTurn } from "../../core/domain/events.ts";
import { teamRoles } from "../../core/domain/team.ts";
import { attachedNames } from "../../core/domain/workflows/listing.ts";
import { registry } from "../../features/registry.ts";
import type { AgentDetailsQueries } from "../../ports/store/agent-activity.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { defaultWorktreesDir, listInstances } from "../claude/instances.ts";
import { loadAgents } from "../definitions/agents.ts";
import { loadTeams } from "../definitions/teams.ts";
import { listWorkflows } from "../definitions/workflow-listing.ts";
import { agentFacts } from "../swipl/facts.ts";
import type { Reaches } from "../swipl/reach.ts";

export type { AgentDetails };

type Deps = {
  store: AgentDetailsQueries &
    Pick<ThreadQueries, "threadMessages"> &
    Pick<Repositories, "approvals" | "tasks">;
  agentsDir: string;
  reaches: Reaches;
  /** The gate's rules folder, to list the files every decision consults. */
  rulesDir?: string;
  /** Where Claude worktrees live; default `data/worktrees` next to the agents folder. */
  worktreesDir?: string;
  /** The agent's running turns, kept from live events (ADR 0053). */
  live?: (agent: string) => LiveTurn[];
  /** Where agents' notes live; default `data/memory` under the process root (ADR 0125). */
  memoryRoot?: string;
};

const fact = ({ name, args }: { name: string; args: unknown[] }) =>
  `${name}(${args.map(String).join(", ")})`;

function ruleFiles(dir: string | undefined): string[] {
  if (!dir) return [];
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".pl"))
      .sort();
  } catch {
    return [];
  }
}

/** `GET /api/agents/:id`: everything about one agent (ADR 0045). */
export function agentRoutes(app: Hono, deps: Deps): void {
  app.get("/api/agents/:id", (c) => {
    const id = c.req.param("id");
    const agent = loadAgents(deps.agentsDir, deps.memoryRoot).find(
      (a) => a.id === id,
    );
    if (!agent) return c.json({ error: `no agent '${id}'` }, 404);
    let definition: AgentDetails["definition"];
    let facts: string[] = [];
    try {
      const spec = agent.load();
      const {
        dir: _,
        systemPrompt,
        featureContext: __,
        soul = "",
        user = "",
        ...frontmatter
      } = spec;
      definition = { frontmatter, systemPrompt, soul, user };
      facts = agentFacts([spec]).map(fact);
    } catch (e) {
      // A broken agent.md still shows its activity.
      definition = { error: e instanceof Error ? e.message : String(e) };
    }
    const team = teamRoles(loadTeams(deps.agentsDir).teams).get(id)?.team;
    const details: AgentDetails = {
      id,
      definition,
      // Each feature's view, at this key position (ADR 0132).
      ...Object.assign(
        {},
        ...registry.features.map((f) => f.agentView?.(agent) ?? {}),
      ),
      rules: {
        facts,
        reaches: deps.reaches()[id] ?? [],
        files: ruleFiles(deps.rulesDir),
      },
      approvals: deps.store.approvals.pending().filter((a) => a.agent === id),
      live: deps.live?.(id) ?? [],
      instances: listInstances({
        store: deps.store,
        agentsDir: deps.agentsDir,
        ...(deps.memoryRoot !== undefined && { memoryRoot: deps.memoryRoot }),
        worktreesDir: deps.worktreesDir ?? defaultWorktreesDir(deps.agentsDir),
        agent: id,
      }).map(({ path: _, workspace: __, ...rest }) => rest),
      workflows: attachedNames(listWorkflows(deps.agentsDir), [
        `agent:${id}`,
        ...(team ? [`team:${team}`] : []),
      ]),
      ...deps.store.activity(id),
    };
    return c.json(details);
  });
}
