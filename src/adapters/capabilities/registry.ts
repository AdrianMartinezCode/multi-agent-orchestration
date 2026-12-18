// The capabilities an agent may name in `capabilities:` (ADR 0100), and the
// helpers every runner shares: options parsing, MCP server configs, prompt
// lines, the gate's view of a capability tool call and its static facts.
import { join } from "node:path";
import { pluginRootOfAgent } from "../../core/domain/plugin-root.ts";
import type { AgentSpec } from "../../core/domain/types.ts";
import type {
  Capability,
  CapabilityContext,
  CapabilityUse,
  OptionProblem,
  StdioServer,
} from "../../ports/capabilities.ts";
import { browser } from "./browser.ts";
import { devserver } from "./devserver.ts";

/** Every capability, by name. Adding one is a file in this folder and a line here. */
export const CAPABILITIES: Record<string, Capability> = {
  [browser.name]: browser as Capability,
  [devserver.name]: devserver as Capability,
};

export const CAPABILITY_NAMES = Object.keys(CAPABILITIES);

const NAME = /^[a-z][a-z0-9_]*$/;
for (const name of CAPABILITY_NAMES) {
  if (!NAME.test(name)) throw new Error(`bad capability name '${name}'`);
}

/**
 * `capabilities:` as a list of names (`[browser]`) or a mapping of names to
 * options (`{ browser: { origins: [...] } }`, `browser: null` for defaults).
 */
export function parseCapabilities(
  value: unknown,
  fail: OptionProblem,
): CapabilityUse[] {
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((v) => {
        if (typeof v !== "string") {
          return fail("must be a list of capability names or a mapping");
        }
        return [v.trim(), null];
      })
    : typeof value === "object" && value !== null
      ? Object.entries(value)
      : fail("must be a list of capability names or a mapping");
  const seen = new Set<string>();
  return entries.map(([name, raw]) => {
    const cap = CAPABILITIES[name];
    if (!cap) {
      return fail(
        `unknown capability '${name}' (one of ${CAPABILITY_NAMES.join(", ")})`,
      );
    }
    if (seen.has(name)) return fail(`'${name}' is listed twice`);
    seen.add(name);
    const options = cap.parseOptions(raw, (problem) =>
      fail(`${name}: ${problem}`),
    );
    return { name, options };
  });
}

/** `data/capabilities/<name>/<agent>` in the project that holds `agents/`. */
export function capabilityOutputDir(
  spec: Pick<AgentSpec, "id" | "dir" | "serverRoot">,
  name: string,
): string {
  return join(
    spec.serverRoot ?? pluginRootOfAgent(spec.dir).serverRoot,
    "data",
    "capabilities",
    name,
    spec.id,
  );
}

/** Each capability the agent uses, with its MCP server. */
export function capabilityServers(
  spec: Pick<AgentSpec, "id" | "dir" | "serverRoot" | "capabilities">,
  opts: { images: boolean },
): { name: string; server: StdioServer }[] {
  return (spec.capabilities ?? []).flatMap(({ name, options }) => {
    const cap = CAPABILITIES[name];
    if (!cap) return [];
    const ctx: CapabilityContext = {
      agent: spec.id,
      outputDir: capabilityOutputDir(spec, name),
      images: opts.images,
    };
    return [{ name, server: cap.server(options, ctx) }];
  });
}

/** MCP server entries (`type: stdio`) for Claude's `--mcp-config` or the SDK's `mcpServers`. */
export function claudeCapabilityServers(
  spec: Pick<AgentSpec, "id" | "dir" | "serverRoot" | "capabilities">,
): Record<string, StdioServer & { type: "stdio" }> {
  return Object.fromEntries(
    capabilityServers(spec, { images: true }).map(({ name, server }) => [
      name,
      { type: "stdio" as const, ...server },
    ]),
  );
}

/** The system prompt section for the agent's capabilities; "" for none. */
export function capabilityPrompt(
  spec: Pick<AgentSpec, "capabilities">,
): string {
  const parts = (spec.capabilities ?? []).flatMap(({ name, options }) => {
    const cap = CAPABILITIES[name];
    return cap ? [cap.prompt(options)] : [];
  });
  return parts.length > 0 ? `## Capabilities\n${parts.join("\n\n")}` : "";
}

/** `mcp__browser__browser_navigate` → the capability and its tool; null for others. */
export function capabilityTool(
  tool: string,
): { capability: Capability; tool: string } | null {
  const m = /^mcp__([a-z][a-z0-9_]*)__(.+)$/.exec(tool);
  if (!m) return null;
  const capability = CAPABILITIES[m[1] as string];
  return capability ? { capability, tool: m[2] as string } : null;
}

/** `capability_denied/2` and `capability_risky/2` for every capability. */
export function capabilityFacts(): { name: string; args: string[] }[] {
  return Object.values(CAPABILITIES).flatMap((c) => [
    ...c.denied.map((t) => ({ name: "capability_denied", args: [c.name, t] })),
    ...c.risky.map((t) => ({ name: "capability_risky", args: [c.name, t] })),
  ]);
}
