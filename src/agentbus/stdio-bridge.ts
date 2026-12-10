// A stdio MCP server that forwards the external task tools to a running
// server's `/mcp/external` (ADR 0072). Claude Desktop runs local MCP servers
// only as stdio commands, so it starts this inside WSL with `wsl.exe`; every
// call still goes through the server, its gate and its event log.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { EXTERNAL_TOOLS } from "./external.ts";
import { APPROVAL_TOOLS } from "./external-approvals.ts";
import { NOTICE_TOOLS, noticeInstructions } from "./external-notices.ts";

export type BridgeOptions = {
  /** The server's base URL, e.g. `http://127.0.0.1:7777`. */
  url: string;
  /** The `external:<name>` caller's token. */
  token: string;
  /**
   * The Claude session that started the bridge (`CLAUDE_CODE_SESSION_ID`),
   * sent as `x-agentbus-session` so notices reach only it (ADR 0118).
   */
  session?: string;
  /** fetch for the HTTP side; tests pass the app's own. */
  fetch?: typeof fetch;
};

const failure = (text: string): CallToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
});

/** One call over a fresh HTTP session: the endpoint is stateless, and the server may restart. */
async function forward(
  opts: BridgeOptions,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const client = new Client({ name: "agentbus-stdio-bridge", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/mcp/external", opts.url), {
        requestInit: {
          headers: {
            authorization: `Bearer ${opts.token}`,
            ...(opts.session && { "x-agentbus-session": opts.session }),
          },
        },
        ...(opts.fetch && { fetch: opts.fetch }),
      }),
    );
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return failure(
      (e as { code?: unknown }).code === 401 || /bad token/.test(why)
        ? "the agent server refused this caller's token; add it again with `pnpm cli external add <name> --token-file ...`"
        : `the agent server is not reachable at ${opts.url} (${why}); start it with \`pnpm cli serve\``,
    );
  }
  try {
    return (await client.callTool({
      name,
      arguments: args,
    })) as CallToolResult;
  } finally {
    await client.close();
  }
}

/**
 * Serves the task tools on `transport` (stdio in use). The tool list is the
 * server's own, so it works while the agent server is down; calls then say so.
 */
export async function runStdioBridge(
  opts: BridgeOptions,
  transport: Transport,
): Promise<Server> {
  const server = new Server(
    { name: "agentbus", version: "1" },
    {
      capabilities: { tools: {} },
      instructions: noticeInstructions(opts.session),
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    // Static, so it works with the server down; the server refuses ungranted callers.
    tools: [...EXTERNAL_TOOLS, ...NOTICE_TOOLS, ...APPROVAL_TOOLS],
  }));
  server.setRequestHandler(CallToolRequestSchema, (req) =>
    forward(opts, req.params.name, req.params.arguments ?? {}),
  );
  await server.connect(transport);
  return server;
}
