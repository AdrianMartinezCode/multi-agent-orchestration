import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { runTool } from "../../core/app/act.ts";
import type { ActionKey } from "../../core/app/approvals.ts";
import type { CancelRegistry } from "../../core/app/cancel.ts";
import { pluginsEnv, taskOfThread } from "../../core/app/plugins-env.ts";
import type { ServiceStore } from "../../core/app/task-service.ts";
import { threadContext } from "../../core/app/thread-context.ts";
import { agentToolSpecs } from "../../core/app/tools.ts";
import type { OpenTurn } from "../../core/app/turns.ts";
import type { LoadedAgent } from "../../core/domain/agent.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import { stepDecision } from "../../core/domain/gate.ts";
import type { ToolCall } from "../../core/domain/types.ts";
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate } from "../../ports/gate.ts";
import type { Ids } from "../../ports/ids.ts";
import type { AuditEntry } from "../../ports/store/audit.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import type { Workspace } from "../../ports/workspace.ts";

export type AgentbusDeps = {
  store: ServiceStore & Pick<ThreadQueries, "threadTurns" | "threadTainted">;
  gate: Gate;
  actionKey: ActionKey;
  events: EventPublisher;
  workspace: Workspace;
  definitions: Definitions;
  ids: Ids;
  clock: Clock;
  /** For the plugin tools (ADR 0160). */
  pluginsFile?: string;
  cancels?: CancelRegistry;
};

/**
 * The agent with its code tools (ADR 0082). A broken `agent.ts` leaves only
 * the built-in tools, so the agent can still send and finish its turn.
 */
async function loaded(turn: OpenTurn): Promise<LoadedAgent> {
  try {
    return await turn.agent.loadWithCode();
  } catch (err) {
    if (!(err instanceof AgentConfigError) || !err.file.endsWith("agent.ts")) {
      throw err;
    }
    process.stderr.write(`agentbus: ${err.message}\n`);
    return {
      spec: turn.agent.load(),
      tools: new Map(),
      code: { tools: new Map() },
    };
  }
}

/** The MCP server for one request, acting for the agent of `turn` (ADR 0023). */
function agentbus(turn: OpenTurn, deps: AgentbusDeps): Server {
  const server = new Server(
    { name: "agentbus", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { spec } = await loaded(turn);
    return {
      tools: agentToolSpecs(spec).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.parameters as { type: "object" },
      })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const call: ToolCall = {
      id: randomUUID(),
      name: req.params.name,
      args: req.params.arguments ?? {},
    };
    const { spec, tools } = await loaded(turn);
    const plugins = pluginsEnv(deps);
    const task = taskOfThread(deps.store, turn.message.thread);
    let audited: AuditEntry | undefined;
    const { content, decision } = await runTool(call, {
      trigger: turn.message,
      spec,
      agent: turn.agent,
      gate: deps.gate,
      workspace: deps.workspace,
      definitions: deps.definitions,
      ids: deps.ids,
      clock: deps.clock,
      thread: threadContext(deps.store, turn.message),
      approvals: deps,
      // The call already happened; write its decision now, like the hook does.
      audit: (entry) => {
        audited = entry;
        deps.store.audit(entry);
      },
      // Held in the turn until the runner commits it (ADR 0014).
      outgoing: turn.outgoing,
      questions: turn.questions,
      taskOps: turn.taskOps,
      tools,
      path: "agentbus",
      ...(plugins && { plugins }),
      ...(task && { task }),
    });
    turn.toolCalls.push(call);
    turn.steps.push({
      kind: "tool_call",
      name: call.name,
      args: call.args,
      result: content,
      ...(decision && { decision: stepDecision(decision) }),
    });
    deps.events.emit({
      type: "tool_result",
      agent: spec.id,
      messageId: turn.message.id,
      call,
      result: content,
      ...(decision && { decision: stepDecision(decision) }),
      ...(audited && {
        audit: { action: audited.action, args: audited.args },
      }),
    });
    return {
      content: [{ type: "text", text: content }],
      isError: content.startsWith("error:"),
    };
  });
  return server;
}

/**
 * Answers one MCP request over stateless streamable HTTP: a fresh server and
 * transport per request, JSON responses, no MCP sessions. The caller has already
 * matched the per-turn token to `turn`.
 */
export async function handleAgentbus(
  req: Request,
  turn: OpenTurn,
  deps: AgentbusDeps,
): Promise<Response> {
  const server = agentbus(turn, deps);
  // No sessionIdGenerator: stateless mode.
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
