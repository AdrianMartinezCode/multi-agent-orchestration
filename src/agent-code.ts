// An agent's own code, `agents/<id>/agent.ts` (ADR 0082). Optional; read
// fresh on every turn like `agent.md`: the import carries the file's mtime
// and size, so an edit loads on the next turn. Modules it imports are not
// reloaded until the server restarts.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AgentConfigError } from "./frontmatter.ts";
import { TOOL_SPECS } from "./tools.ts";
import type { AgentId, CodeToolDef } from "./types.ts";

/** What a tool's `run` gets besides its arguments. */
export type ToolContext = {
  agent: AgentId;
  thread: string;
  /** The message whose turn called the tool. */
  messageId: string;
  /** The agent's folder. */
  dir: string;
};

/** A tool the agent offers its model, gated as `custom_tool` (ADR 0082). */
export type AgentTool = CodeToolDef & {
  /** Text for the model; other values are sent as JSON. Throwing reports an error. */
  run(args: Record<string, unknown>, ctx: ToolContext): unknown;
};

/** What `agent.ts` default-exports. Later phases add hooks and a runner. */
export type AgentDefinition = { tools?: AgentTool[] };

/** Typed identity: `export default defineAgent({ tools: [...] })`. */
export function defineAgent(def: AgentDefinition): AgentDefinition {
  return def;
}

const TOOL_NAME = /^[a-z][a-z0-9_]*$/;
const BUILT_IN = new Set(TOOL_SPECS.map((t) => t.name));

/** The agent's code tools by name; empty without `agent.ts`. Throws `AgentConfigError`. */
export async function loadAgentTools(
  dir: string,
): Promise<Map<string, AgentTool>> {
  const file = join(dir, "agent.ts");
  if (!existsSync(file)) return new Map();
  const { mtimeMs, size } = statSync(file);
  let mod: { default?: unknown };
  try {
    mod = await import(`${pathToFileURL(file).href}?v=${mtimeMs}-${size}`);
  } catch (err) {
    throw new AgentConfigError(
      file,
      null,
      `does not load: ${(err as Error).message}`,
    );
  }
  const def = mod.default;
  if (typeof def !== "object" || def === null) {
    throw new AgentConfigError(
      file,
      null,
      "must default-export defineAgent({ ... })",
    );
  }
  const tools = (def as AgentDefinition).tools ?? [];
  if (!Array.isArray(tools)) {
    throw new AgentConfigError(file, "tools", "must be a list of tools");
  }
  const byName = new Map<string, AgentTool>();
  for (const tool of tools) {
    const problem = toolProblem(tool, byName);
    if (problem) throw new AgentConfigError(file, "tools", problem);
    byName.set(tool.name, tool);
  }
  return byName;
}

function toolProblem(
  tool: AgentTool,
  seen: Map<string, AgentTool>,
): string | null {
  const name = (tool as { name?: unknown })?.name;
  if (typeof name !== "string" || !TOOL_NAME.test(name)) {
    return `each tool needs a name matching ${TOOL_NAME} (got ${JSON.stringify(name)})`;
  }
  if (BUILT_IN.has(name)) return `'${name}' is a built-in tool`;
  if (seen.has(name)) return `'${name}' is defined twice`;
  if (typeof tool.description !== "string" || tool.description.trim() === "") {
    return `'${name}' needs a description`;
  }
  const params = tool.parameters as { type?: unknown } | undefined;
  if (
    typeof params !== "object" ||
    params === null ||
    params.type !== "object"
  ) {
    return `'${name}' parameters must be a JSON Schema with type: "object"`;
  }
  if (tool.risky !== undefined && typeof tool.risky !== "boolean") {
    return `'${name}' risky must be true or false`;
  }
  if (typeof tool.run !== "function") return `'${name}' needs a run function`;
  return null;
}

/** The data part of each tool, for the spec, the gate facts and the model. */
export function toolDefs(tools: Map<string, AgentTool>): CodeToolDef[] {
  return [...tools.values()].map(
    ({ name, description, parameters, risky }) => ({
      name,
      description,
      parameters,
      ...(risky && { risky: true }),
    }),
  );
}
