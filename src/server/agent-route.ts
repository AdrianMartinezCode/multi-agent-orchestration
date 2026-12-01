import { readdirSync } from "node:fs";
import type { Hono } from "hono";
import { loadAgents } from "../agent.ts";
import { agentFacts } from "../prolog/facts.ts";
import type { Reaches } from "../prolog/reach.ts";
import type { AgentActivity } from "../store/agent-details.ts";
import type { Approval } from "../store/approvals.ts";
import type { Store } from "../store.ts";
import type { AgentSpec } from "../types.ts";

/** The body of `GET /api/agents/:id`. */
export type AgentDetails = AgentActivity & {
  id: string;
  definition:
    | {
        frontmatter: Omit<AgentSpec, "dir" | "systemPrompt" | "memory">;
        systemPrompt: string;
        memory: string;
      }
    | { error: string };
  rules: { facts: string[]; reaches: string[]; files: string[] };
  approvals: Approval[];
};

type Deps = {
  store: Store;
  agentsDir: string;
  reaches: Reaches;
  /** The gate's rules folder, to list the files every decision consults. */
  rulesDir?: string;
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
    const agent = loadAgents(deps.agentsDir).find((a) => a.id === id);
    if (!agent) return c.json({ error: `no agent '${id}'` }, 404);
    let definition: AgentDetails["definition"];
    let facts: string[] = [];
    try {
      const spec = agent.load();
      const { dir: _, systemPrompt, memory, ...frontmatter } = spec;
      definition = { frontmatter, systemPrompt, memory };
      facts = agentFacts([spec]).map(fact);
    } catch (e) {
      // A broken agent.md still shows its activity.
      definition = { error: e instanceof Error ? e.message : String(e) };
    }
    const details: AgentDetails = {
      id,
      definition,
      rules: {
        facts,
        reaches: deps.reaches()[id] ?? [],
        files: ruleFiles(deps.rulesDir),
      },
      approvals: deps.store.approvals.pending().filter((a) => a.agent === id),
      ...deps.store.activity(id),
    };
    return c.json(details);
  });
}
