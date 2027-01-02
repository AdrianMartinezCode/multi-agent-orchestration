import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { LoadedAgent } from "../../../../core/agent/domain/model/agent-code.ts";
import type { ThreadContextReads } from "../../../../core/engine/entity-use-cases.ts";
import type { ListTurnToolsPort } from "../../../../core/engine/list-turn-tools/list-turn-tools.port.ts";
import { ListTurnToolsQuery } from "../../../../core/engine/list-turn-tools/list-turn-tools.query.ts";
import type { OpenTurn } from "../../../../core/engine/open-turn.ts";
import { RunToolCallCommand } from "../../../../core/engine/run-tool-call/run-tool-call.command.ts";
import type { RunToolCallPort } from "../../../../core/engine/run-tool-call/run-tool-call.port.ts";
import { GetThreadContextQuery } from "../../../../core/message/queries/get-thread-context/get-thread-context.query.ts";
import { AgentConfigError } from "../../../../core/shared/agent-config.error.ts";
import type { ToolCall } from "../../../../core/turn/domain/model/tool-call.ts";

export type AgentbusDeps = {
  runToolCall: RunToolCallPort;
  tasks: ThreadContextReads;
  listTurnTools: ListTurnToolsPort;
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
    const listed = deps.listTurnTools.execute(
      new ListTurnToolsQuery(spec, turn.message.thread),
    );
    return {
      tools: listed.map((t) => ({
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
    // Held in the turn until the runner commits it (ADR 0014); the audit row
    // of an `agentbus` call is written at once, so none is held here.
    const effects = {
      outgoing: turn.outgoing,
      questions: turn.questions,
      taskOps: turn.taskOps,
      toolCalls: turn.toolCalls,
      steps: turn.steps,
      givenReads: turn.givenReads,
      audit: [],
      texts: [],
    };
    const scope = {
      trigger: turn.message,
      spec,
      agent: turn.agent,
      tools,
      thread: deps.tasks.getThreadContext.execute(
        new GetThreadContextQuery(turn.message),
      ),
    };
    const content = await deps.runToolCall.execute(
      new RunToolCallCommand(call, effects, scope, "agentbus"),
    );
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
