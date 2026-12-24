import type { Hono } from "hono";
import {
  conversationMessages,
  threadGraph,
} from "../../core/app/queries/graph.ts";
import { instanceMetrics } from "../../core/app/queries/instance-metrics.ts";
import {
  subagentRuns,
  threadSubagents,
} from "../../core/app/queries/subagents.ts";
import { RunReader } from "../../core/app/queries/workflow-runs.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type {
  FeatureRepositories,
  Repositories,
} from "../../ports/store/store.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";

/**
 * `GET /api/threads`, `GET /api/threads/:id/graph` and
 * `GET /api/threads/:id/messages?a=&b=` (ADR 0043).
 */
export function threadRoutes(
  app: Hono,
  deps: {
    store: ThreadQueries &
      Pick<Repositories, "steps" | "tasks"> &
      FeatureRepositories;
    definitions: Definitions;
  },
): void {
  const { store } = deps;

  app.get("/api/threads", (c) => {
    const raw = c.req.query("limit");
    const limit = raw === undefined ? 100 : Number(raw);
    if (!Number.isInteger(limit) || limit <= 0 || limit > 1000) {
      return c.json({ error: "limit must be an integer from 1 to 1000" }, 400);
    }
    // Workflow and step come from the tasks of each thread (ADR 0115).
    const threads = store.threads(limit);
    const fields = new RunReader(store, deps.definitions).threadFields(
      threads.map((t) => t.id),
    );
    return c.json(
      threads.map((t) => {
        const run = fields.get(t.id);
        return run ? { ...t, ...run } : t;
      }),
    );
  });

  app.get("/api/threads/:id/graph", (c) => {
    const id = c.req.param("id");
    const messages = store.threadMessages(id);
    const graph = threadGraph(id, messages);
    if (!graph) return c.json({ error: `no thread '${id}'` }, 404);
    // Each message's turn belongs to its recipient; steps exist only for committed turns.
    graph.subagents = threadSubagents(
      messages.map((m) => ({
        agent: m.to,
        steps: store.steps.subagentSteps(m.id),
      })),
    );
    return c.json(graph);
  });

  // The runs of one subagent node in the tree (ADR 0052).
  app.get("/api/threads/:id/subagents", (c) => {
    const id = c.req.param("id");
    const agent = c.req.query("agent");
    const type = c.req.query("type");
    if (!agent || !type) return c.json({ error: "give agent and type" }, 400);
    const messages = store.threadMessages(id);
    if (messages.length === 0) {
      return c.json({ error: `no thread '${id}'` }, 404);
    }
    return c.json(
      subagentRuns(
        messages.map((m) => ({
          messageId: m.id,
          agent: m.to,
          steps: store.steps.subagentSteps(m.id),
        })),
        agent,
        type,
      ),
    );
  });

  // What each agent instance in the thread used over its turns (ADR 0057).
  app.get("/api/threads/:id/metrics", (c) => {
    const id = c.req.param("id");
    if (store.threadMessages(id).length === 0) {
      return c.json({ error: `no thread '${id}'` }, 404);
    }
    return c.json(instanceMetrics(store.threadTurnMetrics(id)));
  });

  app.get("/api/threads/:id/messages", (c) => {
    const id = c.req.param("id");
    const messages = store.threadMessages(id);
    if (messages.length === 0) {
      return c.json({ error: `no thread '${id}'` }, 404);
    }
    const a = c.req.query("a");
    const b = c.req.query("b");
    if ((a === undefined) !== (b === undefined)) {
      return c.json({ error: "give both a and b, or neither" }, 400);
    }
    return c.json(
      a !== undefined && b !== undefined
        ? conversationMessages(messages, a, b)
        : messages,
    );
  });
}
