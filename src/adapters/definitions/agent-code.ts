// Loads an agent's own code, `agents/<id>/agent.ts` (ADR 0082, 0084).
// Optional; read fresh on every turn like `agent.md`: the import carries the
// file's mtime and size, so an edit loads on the next turn. Modules it imports
// are not reloaded until the server restarts.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { TOOL_SPECS } from "../../core/app/tools.ts";
import type {
  AgentCode,
  AgentDefinition,
  AgentTool,
} from "../../core/domain/agent-code.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import { registry } from "../../features/registry.ts";

const HOOKS = ["context", "afterTurn", "run"] as const;

const TOOL_NAME = /^[a-z][a-z0-9_]*$/;
/** Names an agent's code tool may not take; the registry is read lazily. */
const builtIn = () =>
  new Set([...TOOL_SPECS.map((t) => t.name), ...registry.tools.keys()]);

/** The agent's code tools by name; empty without `agent.ts`. Throws `AgentConfigError`. */
export async function loadAgentTools(
  dir: string,
): Promise<Map<string, AgentTool>> {
  return (await loadAgentCode(dir)).tools;
}

/** Tools and hooks of `agent.ts`; none without the file. Throws `AgentConfigError`. */
export async function loadAgentCode(dir: string): Promise<AgentCode> {
  const file = join(dir, "agent.ts");
  if (!existsSync(file)) return { tools: new Map() };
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
  const code: AgentCode = { tools: byName };
  for (const hook of HOOKS) {
    const fn = (def as AgentDefinition)[hook];
    if (fn === undefined) continue;
    if (typeof fn !== "function") {
      throw new AgentConfigError(file, hook, "must be a function");
    }
    Object.assign(code, { [hook]: fn });
  }
  return code;
}

function toolProblem(
  tool: AgentTool,
  seen: Map<string, AgentTool>,
): string | null {
  const name = (tool as { name?: unknown })?.name;
  if (typeof name !== "string" || !TOOL_NAME.test(name)) {
    return `each tool needs a name matching ${TOOL_NAME} (got ${JSON.stringify(name)})`;
  }
  if (builtIn().has(name)) return `'${name}' is a built-in tool`;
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
