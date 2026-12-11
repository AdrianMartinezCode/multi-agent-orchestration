// The MCP server outside Claude sessions use to hand agents tasks (ADR 0066).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { registry } from "../features/registry.ts";
import type { ExternalTool } from "../features/types.ts";
import type { Subscriber } from "../store/subscriptions.ts";
import type { Caller } from "../store/tasks.ts";
import { TaskError, type TaskServiceDeps } from "../task-service.ts";
import {
  callNoticeTool,
  isNoticeTool,
  NOTICE_TOOLS,
  noticeInstructions,
  withNotices,
} from "./external-notices.ts";

const def = ({ name, description, inputSchema }: ExternalTool) => ({
  name,
  description,
  inputSchema,
});

const featureTools = (): ExternalTool[] =>
  registry.externalParts.flatMap((p) => p.tools);

/**
 * Each feature's tools offered to every caller, in load order: the task tools
 * first (ADR 0128, 0138).
 */
export const externalTools = () =>
  featureTools()
    .filter((t) => !t.offered)
    .map(def);

/**
 * The tasks feature's tools offered to every caller, for the stdio bridge's
 * list (ADR 0072, 0138); it does not show other features' tools yet.
 */
export const bridgeToolDefs = () =>
  registry.externalParts
    .filter((p) => p.feature === "tasks")
    .flatMap((p) => p.tools)
    .filter((t) => !t.offered)
    .map(def);

/** The feature tools only some callers see, for `caller` (ADR 0134). */
export const grantedTools = (deps: TaskServiceDeps, caller: Caller) =>
  featureTools()
    .filter((t) => t.offered?.(deps, caller))
    .map(def);

/** Every feature tool only some callers see, for the stdio bridge's list. */
export const grantedToolDefs = () =>
  featureTools()
    .filter((t) => t.offered)
    .map(def);

/**
 * Runs one tool for `caller` in `session` ("" without a session id); the
 * result carries the session's unseen notices (ADR 0118).
 */
export async function callExternalTool(
  deps: TaskServiceDeps,
  caller: Caller,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  session = "",
): Promise<unknown> {
  const who: Subscriber = { caller, session };
  if (isNoticeTool(name)) return callNoticeTool(deps, who, name, args);
  return withNotices(
    deps.store,
    who,
    await callTaskTool(deps, who, name, args, signal),
  );
}

/** A feature's tool (ADR 0128); the task tools are the tasks feature's (ADR 0138). */
async function callTaskTool(
  deps: TaskServiceDeps,
  who: Subscriber,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const feature = registry.external.get(name);
  if (!feature) throw new TaskError(`unknown tool '${name}'`, "bad_request");
  return feature.call(deps, who.caller, args, who.session, signal);
}

function externalServer(
  deps: TaskServiceDeps,
  caller: Caller,
  session: string,
): Server {
  const server = new Server(
    { name: "agentbus", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions: noticeInstructions(session || undefined),
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...externalTools(),
      ...NOTICE_TOOLS,
      ...grantedTools(deps, caller),
    ].map((t) => ({ ...t })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    try {
      const out = await callExternalTool(
        deps,
        caller,
        req.params.name,
        req.params.arguments ?? {},
        extra.signal,
        session,
      );
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return {
        content: [{ type: "text", text: `error: ${text}` }],
        isError: true,
      };
    }
  });
  return server;
}

/**
 * Answers one MCP request for an outside caller whose token was already
 * checked, in `session` (from `x-agentbus-session`, "" without one).
 */
export async function handleExternal(
  req: Request,
  caller: Caller,
  deps: TaskServiceDeps,
  session = "",
): Promise<Response> {
  const server = externalServer(deps, caller, session);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
