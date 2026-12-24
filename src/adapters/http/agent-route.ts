import type { Hono } from "hono";
import type { AgentDetails } from "../../contract/views.ts";
import type { LiveTurn } from "../../core/domain/events.ts";
import { teamRoles } from "../../core/domain/team.ts";
import { attachedNames } from "../../core/domain/workflows/listing.ts";
import { registry } from "../../features/registry.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { AgentDetailsQueries } from "../../ports/store/agent-activity.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { defaultWorktreesDir, listInstances } from "../claude/instances.ts";
import { loadAgents, pluginAgents } from "../definitions/agents.ts";
import { agentFacts } from "../swipl/facts.ts";
import type { Reaches } from "../swipl/reach.ts";
import { ruleNames } from "../swipl/rules.ts";

export type { AgentDetails };

type Deps = {
  store: AgentDetailsQueries &
    Pick<ThreadQueries, "threadMessages"> &
    Pick<Repositories, "approvals" | "tasks">;
  agentsDir: string;
  /** Core's definitions and each loaded plugin's, whose agents this route serves (ADR 0154). */
  definitions: Definitions;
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
    return ruleNames(dir);
  } catch {
    return [];
  }
}

/** `GET /api/agents/:id`: everything about one agent (ADR 0045). */
export function agentRoutes(app: Hono, deps: Deps): void {
  app.get("/api/agents/:id", (c) => {
    const id = c.req.param("id");
    // Core's agents, then each loaded plugin's, as `/api/agents` lists them.
    const agent = [
      ...loadAgents(deps.agentsDir, deps.memoryRoot),
      ...pluginAgents(
        deps.definitions.plugins().plugins,
        deps.agentsDir,
        deps.memoryRoot,
      ),
    ].find((a) => a.id === id);
    if (!agent) return c.json({ error: `no agent '${id}'` }, 404);
    let definition: AgentDetails["definition"];
    let facts: string[] = [];
    let specTeam: string | undefined;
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
      specTeam = spec.team;
    } catch (e) {
      // A broken agent.md still shows its activity.
      definition = { error: e instanceof Error ? e.message : String(e) };
    }
    const team =
      teamRoles(deps.definitions.teams().teams).get(id)?.team ?? specTeam;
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
        definitions: deps.definitions,
        worktreesDir: deps.worktreesDir ?? defaultWorktreesDir(deps.agentsDir),
        agent: id,
      }).map(({ path: _, workspace: __, ...rest }) => rest),
      workflows: attachedNames(deps.definitions.workflows(), [
        `agent:${id}`,
        ...(team ? [`team:${team}`] : []),
      ]),
      ...deps.store.activity(id),
    };
    return c.json(details);
  });

  /** `GET /api/agents/:id/turns/:messageId/steps`: the steps of one of the agent's turns. */
  app.get("/api/agents/:id/turns/:messageId/steps", (c) => {
    const steps = deps.store.turnSteps(
      c.req.param("id"),
      c.req.param("messageId"),
    );
    if (!steps) return c.json({ error: "no such turn of this agent" }, 404);
    return c.json(steps);
  });
}
