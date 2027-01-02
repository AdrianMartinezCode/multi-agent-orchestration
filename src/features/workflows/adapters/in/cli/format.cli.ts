// What the `shapes` commands share: their context, their arguments and a graph
// as text.

import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import type { CliCommand } from "../../../../adapter-types.ts";

export type Ctx = Parameters<CliCommand["run"]>[0];

export const HUMAN = { kind: "human" } as const;

/** The one argument a subcommand takes. */
export function one(args: string[], usage: string): string {
  const [arg, extra] = args;
  if (arg === undefined || extra !== undefined) {
    throw new UsageError(`shapes ${usage}`);
  }
  return arg;
}

/** `--version`, when given. */
export function versionFlag({ flags }: Ctx): number | undefined {
  const raw = flags.version;
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new UsageError(`--version must be a positive integer, got '${raw}'`);
  }
  return n;
}

type Ref = { parameter?: string; node?: string; output?: string };

type JsonNode = {
  id: string;
  kind: "agent" | "human" | "workflow" | "end";
  agent?: string | Ref | string[];
  shape?: string;
  name?: string;
  result?: string;
  instructions?: string;
  outcomes?: string[];
  join?: string;
  max_runs?: number;
  for_each?: { over: Ref; max?: number };
  asks?: "caller" | "human";
};

type JsonEdge = {
  from: string;
  to: string;
  on: string;
  when?: unknown;
  else?: boolean;
  max_times?: number;
};

export type JsonGraph = {
  start: string;
  nodes: JsonNode[];
  edges: JsonEdge[];
  parameters?: {
    name: string;
    type: string;
    description: string;
    required: boolean;
    default?: unknown;
  }[];
  limits?: Record<string, number>;
};

function who({ kind, agent, shape, name, result, asks }: JsonNode): string {
  if (kind === "end") return `end "${name}": ${result}`;
  if (kind === "human") {
    return asks === "human" ? "asks the human, never the caller" : "asks you";
  }
  if (kind === "workflow") return `workflow ${shape}`;
  if (Array.isArray(agent)) return `agent, one of ${agent.join(", ")}`;
  if (typeof agent === "object") return `agent from ${agent.parameter}`;
  return agent === "$owner" ? "the run's owner" : `agent ${agent}`;
}

function extras({ join, max_runs, for_each }: JsonNode): string {
  const over = for_each?.over;
  const notes = [
    ...(over
      ? [`for each of ${over.parameter ?? `${over.node}.${over.output}`}`]
      : []),
    ...(join ? [`join ${join}`] : []),
    ...(max_runs ? [`at most ${max_runs} runs`] : []),
  ];
  return notes.length > 0 ? ` (${notes.join(", ")})` : "";
}

function arrow({ to, when, else: otherwise, max_times }: JsonEdge): string {
  const target = to === "$owner" ? "the run's owner" : to;
  const condition = when ? ` when ${JSON.stringify(when)}` : "";
  const rest = otherwise ? " otherwise" : "";
  const loop = max_times ? ` (loop, at most ${max_times} times)` : "";
  return `-> ${target}${condition}${rest}${loop}`;
}

/** Each node, who does it, and where each of its outcomes leads. */
export function graphLines({ start, nodes, edges, limits }: JsonGraph) {
  const lines = [`graph, starting at ${start}:`];
  for (const node of nodes) {
    lines.push(`  ${node.id}  [${who(node)}]${extras(node)}`);
    const [first] = (node.instructions ?? "").split("\n");
    if (first) lines.push(`      "${first}"`);
    const own = edges.filter((e) => e.from === node.id);
    // Its outcomes in their order, then `error`, `exhausted` and `unchanged`.
    const taken = new Set([...(node.outcomes ?? []), ...own.map((e) => e.on)]);
    for (const on of taken) {
      const leading = own.filter((e) => e.on === on);
      if (leading.length === 0) lines.push(`      ${on} -> (no edge)`);
      for (const edge of leading) lines.push(`      ${on} ${arrow(edge)}`);
    }
  }
  if (limits) {
    const told = Object.entries(limits).map(([k, v]) => `${k} ${v}`);
    lines.push(`limits: ${told.join(", ")}`);
  }
  return lines;
}
