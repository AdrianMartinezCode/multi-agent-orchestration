import { Hono } from "hono";
import type { ActionKey } from "../../core/app/approvals.ts";
import { type CancelRegistry, cancelThread } from "../../core/app/cancel.ts";
import type { ModelCatalog } from "../../core/app/models/catalog.ts";
import { isSessionId } from "../../core/app/notices.ts";
import { postFromHuman, UnknownAgentError } from "../../core/app/post.ts";
import type { ServiceStore } from "../../core/app/task-service.ts";
import { TurnRegistry } from "../../core/app/turns.ts";
import {
  type AgentRun,
  type AgentState,
  type LiveTurn,
  runState,
  shownState,
  stateAfter,
  trackLiveTurns,
} from "../../core/domain/events.ts";
import type { Webhook } from "../../core/domain/sources.ts";
import { agentSteps } from "../../core/domain/workflows/listing.ts";
import { adapterRegistry } from "../../features/adapter-registry.ts";
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate } from "../../ports/gate.ts";
import type { Ids } from "../../ports/ids.ts";
import type { AgentDetailsQueries } from "../../ports/store/agent-activity.ts";
import type { DbBrowser } from "../../ports/store/browse.ts";
import type { LogQueries } from "../../ports/store/log.ts";
import type { MetricsQueries } from "../../ports/store/metrics.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import type { Workspace } from "../../ports/workspace.ts";
import { loadAgents, pluginAgents } from "../definitions/agents.ts";
import { fsDefinitions } from "../definitions/definitions.ts";
import { gitWorkspace } from "../git/workspace.ts";
import { handleExternal } from "../mcp/external.ts";
import { handleAgentbus } from "../mcp/server.ts";
import { EventBus } from "../memory/event-bus.ts";
import type { GateExplainer } from "../swipl/gate-explain.ts";
import type { Reaches } from "../swipl/reach.ts";
import { agentRoutes } from "./agent-route.ts";
import { antigravityGateHook } from "./antigravity-gate-route.ts";
import { bearer, localAccess } from "./auth.ts";
import { dbRoutes } from "./db-route.ts";
import { externalRoutes } from "./external-route.ts";
import { type GateApiStore, gateApiRoutes } from "./gate-api-route.ts";
import { gateHook } from "./gate-route.ts";
import { hookRoutes } from "./hooks-route.ts";
import { metricsRoutes } from "./metrics-route.ts";
import { slowRequests } from "./slow-request.ts";
import { liveEvents } from "./sse.ts";
import { teamsRoutes } from "./teams-route.ts";
import { threadRoutes } from "./threads-route.ts";
import { webRoutes } from "./web.ts";

/** Every port the page and the API read: the service's, and the query ports. */
export type AppStore = ServiceStore &
  Pick<MessageQueue, "queuedCounts"> &
  Pick<Repositories, "steps"> &
  ThreadQueries &
  MetricsQueries &
  AgentDetailsQueries &
  DbBrowser &
  LogQueries &
  GateApiStore;

export type AppDeps = {
  store: AppStore;
  agentsDir: string;
  token: string;
  port: number;
  /** The page and the API need no token from local requests (ADR 0083). */
  noAuth?: boolean;
  events?: EventPublisher;
  /** Claude Code turns in progress; `/gate` and `/mcp` accept only their tokens. */
  turns?: TurnRegistry;
  gate: Gate;
  /** The key a grant matches; `main/` takes it from the Prolog adapter. */
  actionKey: ActionKey;
  /** Times the task and notice waits. */
  clock: Clock;
  /** Makes thread, task and turn ids, and checks tokens. */
  ids: Ids;
  /** Normalises the folder a new task names; git on this machine by default. */
  workspace?: Workspace;
  /** The definition files; `main/` builds it, tests may leave it out for one on `agentsDir`. */
  definitions?: Definitions;
  /** Which agents each agent can reach, from `reachable/2`. */
  reaches: Reaches;
  /** Which agents each agent may hand a task to, from `hands_task/2` (ADR 0104); none by default. */
  handsTasks?: Reaches;
  /** Webhook sources from `config/events.json` (ADR 0038); none by default. */
  webhooks?: Map<string, Webhook>;
  /** The built page; `dist/web` by default (ADR 0041). */
  webDir?: string;
  /** The gate's rules folder, listed in agent details (ADR 0045). */
  rulesDir?: string;
  /** Where Claude worktrees live, listed as instances in agent details; default `data/worktrees` next to the agents folder. */
  worktreesDir?: string;
  /** Running turns, so cancelling a thread stops them (ADR 0058). */
  cancels?: CancelRegistry;
  /** Models, chains and routers with their health (ADR 0062). */
  models?: Pick<ModelCatalog, "view" | "kind">;
  /** How often task streams poll the store; tests make it short (ADR 0070). */
  taskPollMs?: number;
  /** Where agents' notes live; default `data/memory` under the process root (ADR 0125). */
  memoryRoot?: string;
  /** The plugin registry file, listed by `GET /api/plugins` (ADR 0154); none lists no plugins. */
  pluginsFile?: string;
  /** Explain, matrix and the rules browser (ADR 0153); those endpoints answer 503 without it. */
  explainer?: GateExplainer;
  /** Where the slow request warning goes; stderr by default. */
  warn?: (line: string) => void;
  /** Milliseconds after which a request is slow; 1000 by default, tests make it short. */
  slowRequestMs?: number;
};

/**
 * Paths that check their own token instead of the page token: per-turn
 * tokens for Claude Code turns (ADR 0021), an outside caller's for
 * `/mcp/external` (ADR 0066).
 */
const TURN_PATHS = [
  "/gate",
  "/gate/antigravity",
  "/mcp",
  "/mcp/external",
  "/external/stream",
  "/external/notices",
  "/external/subscriptions",
  "/external/reactions",
];

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/** The HTTP API. Pure Hono: tests call `app.request()` without opening a port. */
export function createApp(deps: AppDeps): Hono {
  const { store, agentsDir, memoryRoot } = deps;
  const definitions = deps.definitions ?? fsDefinitions(agentsDir);
  const withMemory = memoryRoot !== undefined ? { memoryRoot } : {};
  const events = deps.events ?? new EventBus();
  const turns = deps.turns ?? new TurnRegistry(deps.ids);
  const { gate } = deps;
  const workspace = deps.workspace ?? gitWorkspace;
  // The server's view of each agent, kept current from live events.
  const runs = new Map<string, AgentRun>();
  const liveTurns = new Map<string, LiveTurn>();
  events.subscribe((e) => {
    trackLiveTurns(liveTurns, e);
    const agent = "agent" in e ? e.agent : undefined;
    const change = stateAfter(e, agent ? runs.get(agent) : undefined);
    if (change) runs.set(change.agent, change.run);
  });
  const stateOf = (id: string): AgentState => runState(runs.get(id));
  const app = new Hono();
  app.use(
    "*",
    slowRequests({
      ...(deps.warn && { warn: deps.warn }),
      ...(deps.slowRequestMs !== undefined && {
        thresholdMs: deps.slowRequestMs,
      }),
    }),
  );
  app.use(
    "*",
    localAccess({
      ...deps,
      turnPaths: TURN_PATHS,
      ownAuthPrefixes: ["/hooks/"],
    }),
  );

  webRoutes(app, deps.webDir);

  app.get("/api/agents", (c) => {
    const queued = store.queuedCounts();
    const reaches = deps.reaches();
    const handsTasks = deps.handsTasks?.() ?? {};
    const pending: Record<string, number> = {};
    // Approvals and questions both wait for the human (ADR 0037, 0055).
    for (const a of [
      ...store.approvals.pending(),
      ...store.questions.pending(),
    ]) {
      pending[a.agent] = (pending[a.agent] ?? 0) + 1;
    }
    const shown = (id: string) => ({
      state: shownState(stateOf(id), pending[id] ?? 0),
      running: runs.get(id)?.running ?? 0,
      pending: pending[id] ?? 0,
    });
    const listing = definitions.workflows();
    return c.json(
      [
        ...loadAgents(agentsDir, memoryRoot),
        ...pluginAgents(definitions.plugins().plugins, agentsDir, memoryRoot),
      ].map((agent) => {
        // Absent for core's agents; set for a plugin's, also when it fails to load.
        const plugin = agent.pluginId;
        try {
          const {
            id,
            name,
            route,
            model,
            canMessage,
            acceptsTasksFrom,
            team,
            teamRole,
          } = agent.load();
          const modelKind =
            route === "provider" && model
              ? deps.models?.kind(model)
              : undefined;
          const workflows = agentSteps(
            listing,
            (dir) => definitions.workflow(dir),
            id,
            team,
          );
          return {
            id,
            ...(plugin && { plugin }),
            name,
            route,
            ...(model && { model }),
            ...(modelKind && { modelKind }),
            ...(team && { team, teamRole }),
            ...(workflows.length > 0 && { workflows }),
            canMessage,
            reaches: reaches[id] ?? [],
            acceptsTasksFrom: acceptsTasksFrom ?? [],
            handsTasksTo: handsTasks[id] ?? [],
            ...shown(id),
            queued: queued[id] ?? 0,
          };
        } catch (e) {
          // One broken agent.md must not hide the others.
          return {
            id: agent.id,
            ...(plugin && { plugin }),
            error: errorMessage(e),
            ...shown(agent.id),
            queued: queued[agent.id] ?? 0,
          };
        }
      }),
    );
  });

  teamsRoutes(app, { definitions });

  agentRoutes(app, {
    store,
    agentsDir,
    definitions,
    reaches: deps.reaches,
    ...(deps.rulesDir !== undefined && { rulesDir: deps.rulesDir }),
    ...(deps.worktreesDir !== undefined && {
      worktreesDir: deps.worktreesDir,
    }),
    live: (agent) => [...liveTurns.values()].filter((t) => t.agent === agent),
    ...withMemory,
  });

  // The catalog and live health (ADR 0062); never a key, only whether it is set.
  app.get("/api/models", (c) =>
    c.json(
      deps.models?.view() ?? {
        providers: [],
        models: [],
        chains: [],
        routers: [],
        health: {},
      },
    ),
  );

  app.get("/api/log", (c) => {
    const thread = c.req.query("thread");
    const rawLimit = c.req.query("limit");
    const limit = rawLimit === undefined ? undefined : Number(rawLimit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    return c.json(
      store.log({
        ...(thread !== undefined && { thread }),
        ...(limit !== undefined && { limit }),
      }),
    );
  });

  app.post("/api/messages", async (c) => {
    const input = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const { to, body, thread } = input ?? {};
    if (
      typeof to !== "string" ||
      typeof body !== "string" ||
      (thread !== undefined && typeof thread !== "string")
    ) {
      return c.json(
        {
          error:
            'expected JSON { "to": string, "body": string, "thread"?: string }',
        },
        400,
      );
    }
    try {
      const msg = postFromHuman(
        store,
        definitions,
        { to, body, thread },
        deps.ids,
      );
      events.emit({ type: "message_queued", message: msg });
      return c.json({ id: msg.id, thread: msg.thread }, 201);
    } catch (e) {
      return c.json(
        { error: errorMessage(e) },
        e instanceof UnknownAgentError ? 404 : 400,
      );
    }
  });

  app.get("/api/events", (c) => liveEvents(c, events));

  // Stop a thread's flow: queued messages never run, running turns stop (ADR 0058).
  app.post("/api/threads/:id/cancel", (c) => {
    const id = c.req.param("id");
    if (store.threadMessages(id).length === 0) {
      return c.json({ error: `no thread '${id}'` }, 404);
    }
    return c.json(
      cancelThread(
        { store, events, ...(deps.cancels && { cancels: deps.cancels }) },
        id,
      ),
    );
  });
  threadRoutes(app, { store, definitions });
  metricsRoutes(app, { store, definitions });
  gateApiRoutes(app, {
    store,
    ...(deps.explainer && { explainer: deps.explainer }),
  });
  externalRoutes(app, {
    store,
    definitions,
    clock: deps.clock,
    ...(deps.taskPollMs !== undefined && { pollMs: deps.taskPollMs }),
  });
  // Each feature's routes, with the task service's deps (ADR 0128); the
  // tasks feature's come first (ADR 0138).
  for (const { mount } of adapterRegistry.routes) {
    mount(
      app,
      {
        store,
        gate,
        definitions,
        workspace,
        clock: deps.clock,
        ids: deps.ids,
        events,
        ...(deps.cancels && { cancels: deps.cancels }),
        ...(deps.taskPollMs !== undefined && { pollMs: deps.taskPollMs }),
      },
      {
        agentsDir,
        ...withMemory,
        ...(deps.pluginsFile !== undefined && {
          pluginsFile: deps.pluginsFile,
        }),
      },
    );
  }
  dbRoutes(app, { store });
  hookRoutes(app, {
    store,
    definitions,
    events,
    ids: deps.ids,
    webhooks: deps.webhooks ?? new Map(),
  });

  app.post("/gate", (c) =>
    gateHook(c, { store, gate, actionKey: deps.actionKey, turns, events }),
  );
  app.post("/gate/antigravity", (c) =>
    antigravityGateHook(c, {
      store,
      gate,
      actionKey: deps.actionKey,
      turns,
      events,
    }),
  );

  app.all("/mcp", async (c) => {
    const turn = turns.get(bearer(c));
    if (!turn) return c.json({ error: "missing or bad turn token" }, 401);
    // agy opens an event stream with GET. Ours is stateless and closes it, and
    // agy then drops the server after a few retries; 405 says there is none.
    if (c.req.method === "GET" && turn.agent.load().route === "antigravity") {
      return c.body(null, 405, { Allow: "POST" });
    }
    return handleAgentbus(c.req.raw, turn, {
      store,
      gate,
      actionKey: deps.actionKey,
      events,
      workspace,
      definitions,
      ids: deps.ids,
      clock: deps.clock,
      ...(deps.cancels && { cancels: deps.cancels }),
      ...(deps.pluginsFile !== undefined && {
        pluginsFile: deps.pluginsFile,
      }),
    });
  });

  app.all("/mcp/external", async (c) => {
    const external = store.externals.byToken(bearer(c));
    if (!external) return c.json({ error: "missing or bad token" }, 401);
    // The Claude session behind the call, so notices reach only it (ADR 0118).
    const session = c.req.header("x-agentbus-session") ?? "";
    if (session && !isSessionId(session)) {
      return c.json({ error: "bad x-agentbus-session" }, 400);
    }
    return handleExternal(
      c.req.raw,
      `external:${external.name}`,
      {
        store,
        gate,
        definitions,
        workspace,
        clock: deps.clock,
        ids: deps.ids,
        events,
        ...(deps.cancels && { cancels: deps.cancels }),
        ...(deps.pluginsFile !== undefined && {
          pluginsFile: deps.pluginsFile,
        }),
        ...(deps.worktreesDir !== undefined && {
          worktreesDir: deps.worktreesDir,
        }),
        ...withMemory,
      },
      session,
    );
  });

  return app;
}
