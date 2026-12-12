// A capability (ADR 0100): an extra power an agent opts into with
// `capabilities:` in `agent.md`, backed by one MCP server the runtime starts
// for the agent's turn. The same definition serves every model-driven runner:
// Claude agents get the server in their MCP config, native agents through an
// MCP client in the turn. Every call goes through the gate as the Claude tool
// `mcp__<name>__<tool>`, with the action info `capability(Name, Tool, Target)`.
import type {
  AgentId,
  AgentSpec,
  CapabilityUse,
  ToolSpec,
} from "../core/domain/types.ts";

// Defined in the domain, where `AgentSpec` needs it; reused here (ADR 0100).
export type { CapabilityUse };

/** Stops parsing an option with a problem. */
export type OptionProblem = (problem: string) => never;

/** What a capability's server and prompt may depend on, per agent. */
export type CapabilityContext = {
  agent: AgentId;
  /** A folder for the capability's files (screenshots, traces), made on demand. */
  outputDir: string;
  /** The model sees images in tool results (Claude); native models do not. */
  images: boolean;
};

/** An MCP server started over stdio. */
export type StdioServer = {
  command: string;
  args: string[];
  env?: Record<string, string>;
};

export type Capability<O = unknown> = {
  /** `[a-z][a-z0-9_]*`; also the MCP server name, so tools are `mcp__<name>__*`. */
  name: string;
  /** One line, shown in docs and to orchestrators. */
  description: string;
  /** Reads the agent's options (`null` when it gave none). Throws through `fail`. */
  parseOptions(raw: unknown, fail: OptionProblem): O;
  /** The MCP server for one agent. */
  server(options: O, ctx: CapabilityContext): StdioServer;
  /** Lines for the agent's system prompt. */
  prompt(options: O): string;
  /** Tools the gate always denies (`capability_denied/2`). */
  denied: readonly string[];
  /** Tools that ask in a tainted thread (`capability_risky/2`). */
  risky: readonly string[];
  /** What a call reaches (a URL, a path), for agents' own rules; undefined for none. */
  target?(tool: string, input: Record<string, unknown>): string | undefined;
};

/** The capability tools open for one native turn (ADR 0100). */
export type CapabilitySession = {
  /** The tools offered to the model, named `mcp__<capability>__<tool>`. */
  readonly specs: ToolSpec[];
  has(name: string): boolean;
  /** Calls a tool the gate already allowed; a failure becomes `error: …`. */
  call(name: string, args: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
};

/** What core asks of the capabilities an agent names in `agent.md`. */
export type CapabilityHost = {
  /**
   * Starts every capability server of `spec` for one native turn. Fails the
   * turn when one does not start.
   */
  open(
    spec: Pick<AgentSpec, "id" | "dir" | "capabilities">,
  ): Promise<CapabilitySession>;
  /** The system prompt section for the agent's capabilities; "" for none. */
  prompt(spec: Pick<AgentSpec, "capabilities">): string;
};
