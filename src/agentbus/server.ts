import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { runTool } from "../act.ts";
import type { EventBus } from "../events.ts";
import type { Gate } from "../gate.ts";
import type { Store } from "../store.ts";
import { threadContext } from "../thread-context.ts";
import { TOOL_SPECS } from "../tools.ts";
import type { OpenTurn } from "../turns.ts";
import type { ToolCall } from "../types.ts";

export type AgentbusDeps = { store: Store; gate: Gate; events: EventBus };

/** The MCP server for one request, acting for the agent of `turn` (ADR 0023). */
function agentbus(turn: OpenTurn, deps: AgentbusDeps): Server {
  const server = new Server(
    { name: "agentbus", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_SPECS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.parameters as { type: "object" },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const call: ToolCall = {
      id: randomUUID(),
      name: req.params.name,
      args: req.params.arguments ?? {},
    };
    const spec = turn.agent.load();
    const { content, decision } = await runTool(call, {
      trigger: turn.message,
      spec,
      agent: turn.agent,
      gate: deps.gate,
      thread: threadContext(deps.store, turn.message),
      approvals: deps,
      // The call already happened; write its decision now, like the hook does.
      audit: (entry) => deps.store.audit(entry),
      // Held in the turn until the runner commits it (ADR 0014).
      outgoing: turn.outgoing,
      questions: turn.questions,
      taskOps: turn.taskOps,
    });
    turn.toolCalls.push(call);
    turn.steps.push({
      kind: "tool_call",
      name: call.name,
      args: call.args,
      result: content,
      ...(decision && { decision }),
    });
    deps.events.emit({
      type: "tool_result",
      agent: spec.id,
      messageId: turn.message.id,
      call,
      result: content,
      ...(decision && { decision }),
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
