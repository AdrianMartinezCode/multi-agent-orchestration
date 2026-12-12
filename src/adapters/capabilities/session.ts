// Capabilities for a native turn (ADR 0100): the runtime is the MCP client.
// Each capability's server starts when the turn starts and stops when it
// ends, as Claude Code does for its own turns; the tools are offered to the
// model under the same names Claude sees (`mcp__<name>__<tool>`), so one gate
// rule serves both.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { AgentSpec, ToolSpec } from "../../core/domain/types.ts";
import type { CapabilityHost, StdioServer } from "../../ports/capabilities.ts";
import { capabilityPrompt, capabilityServers } from "./registry.ts";

/** Longest tool result handed to a native model; the rest is cut. */
export const MAX_RESULT_CHARS = 30_000;

/** A tool as the server lists it. */
export type ListedTool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
};

/** One connected capability server. */
export type CapabilityClient = {
  listTools(): Promise<ListedTool[]>;
  /** The result as text for the model; `isError` results start with `error: `. */
  callTool(name: string, args: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
};

/** Starts and connects one server; tests pass a fake. */
export type CapabilityConnector = (
  name: string,
  server: StdioServer,
) => Promise<CapabilityClient>;

type Content = { type: string; text?: string; mimeType?: string };

/** MCP content as text: images are left out, since native models cannot see them. */
export function contentText(content: unknown, isError?: unknown): string {
  const parts = (Array.isArray(content) ? (content as Content[]) : []).map(
    (c) => {
      if (c.type === "text" && typeof c.text === "string") return c.text;
      if (c.type === "image") return `[image ${c.mimeType ?? ""} left out]`;
      if (c.type === "resource") return "[resource left out]";
      return `[${c.type} left out]`;
    },
  );
  let text = parts.join("\n");
  if (text.length > MAX_RESULT_CHARS) {
    text = `${text.slice(0, MAX_RESULT_CHARS)}\n[cut: ${text.length - MAX_RESULT_CHARS} more characters]`;
  }
  return isError === true ? `error: ${text}` : text;
}

/** The real connector: the server as a child process over stdio. */
export const stdioConnector: CapabilityConnector = async (name, server) => {
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    ...(server.env && {
      env: { ...process.env, ...server.env } as Record<string, string>,
    }),
    stderr: "ignore",
  });
  const client = new Client({ name: `agents-${name}`, version: "1.0.0" });
  await client.connect(transport);
  return {
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({
        name: t.name,
        ...(t.description && { description: t.description }),
        inputSchema: t.inputSchema as Record<string, unknown>,
      }));
    },
    async callTool(tool, args) {
      const result = await client.callTool({ name: tool, arguments: args });
      return contentText(result.content, result.isError);
    },
    close: () => client.close(),
  };
};

/** The capability tools open for one native turn. */
export class CapabilitySession {
  private constructor(
    private readonly tools: Map<
      string,
      { client: CapabilityClient; tool: string }
    >,
    readonly specs: ToolSpec[],
    private readonly clients: CapabilityClient[],
  ) {}

  /** No capabilities: no servers, no tools. */
  static empty(): CapabilitySession {
    return new CapabilitySession(new Map(), [], []);
  }

  /**
   * Starts every capability server of `spec` and lists its tools. Fails the
   * turn when one does not start: an agent that asked for a browser should
   * not quietly work without one.
   */
  static async open(
    spec: Pick<AgentSpec, "id" | "dir" | "capabilities">,
    connect: CapabilityConnector = stdioConnector,
  ): Promise<CapabilitySession> {
    const servers = capabilityServers(spec, { images: false });
    if (servers.length === 0) return CapabilitySession.empty();
    const tools = new Map<string, { client: CapabilityClient; tool: string }>();
    const specs: ToolSpec[] = [];
    const clients: CapabilityClient[] = [];
    try {
      for (const { name, server } of servers) {
        const client = await connect(name, server);
        clients.push(client);
        for (const t of await client.listTools()) {
          const full = `mcp__${name}__${t.name}`;
          tools.set(full, { client, tool: t.name });
          specs.push({
            name: full,
            description: t.description ?? t.name,
            parameters: t.inputSchema,
          });
        }
      }
    } catch (err) {
      await Promise.allSettled(clients.map((c) => c.close()));
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`capability server did not start: ${message}`);
    }
    return new CapabilitySession(tools, specs, clients);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Calls a tool the gate already allowed; a throw becomes `error: …`. */
  async call(name: string, args: Record<string, unknown>): Promise<string> {
    const entry = this.tools.get(name);
    if (!entry) return `error: unknown tool '${name}'`;
    try {
      return await entry.client.callTool(entry.tool, args);
    } catch (err) {
      return `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.clients.map((c) => c.close()));
  }
}

/** The `CapabilityHost` port: servers as child processes, or what `connect` starts (tests). */
export function capabilityHost(
  connect: CapabilityConnector = stdioConnector,
): CapabilityHost {
  return {
    open: (spec) => CapabilitySession.open(spec, connect),
    prompt: capabilityPrompt,
  };
}
