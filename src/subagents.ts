import type { TurnStep } from "./steps.ts";

// Subagents a thread's turns used (ADR 0048), for the conversation tree.

/** Claude Code's subagent tool: `Agent`, called `Task` before. */
export const SUBAGENT_TOOLS = ["Agent", "Task"];

export type SubagentUse = {
  /** The agent whose turns started the subagent. */
  agent: string;
  /** `subagent_type`, e.g. `Explore`. */
  type: string;
  /** How many turns started one of this type. */
  turns: number;
  /** Tool calls the subagents made, over those turns. */
  calls: number;
};

/** An allowed subagent tool call in `steps`: a subagent that ran. */
export function subagentStarts(
  steps: TurnStep[],
): { id: string; type: string }[] {
  return steps.flatMap((s) =>
    s.kind === "tool_call" &&
    SUBAGENT_TOOLS.includes(s.name) &&
    s.decision?.decision === "allow" &&
    s.id
      ? [{ id: s.id, type: String(s.args.subagent_type ?? "subagent") }]
      : [],
  );
}

/** Each (agent, subagent type) the turns used, in order of first use. */
export function threadSubagents(
  turns: { agent: string; steps: TurnStep[] }[],
): SubagentUse[] {
  const uses = new Map<string, SubagentUse>();
  for (const { agent, steps } of turns) {
    const seen = new Set<string>();
    for (const start of subagentStarts(steps)) {
      const key = `${agent}\u0000${start.type}`;
      const use = uses.get(key) ?? {
        agent,
        type: start.type,
        turns: 0,
        calls: 0,
      };
      if (!seen.has(key)) use.turns += 1;
      seen.add(key);
      use.calls += steps.filter(
        (s) => s.kind === "tool_call" && s.parent === start.id,
      ).length;
      uses.set(key, use);
    }
  }
  return [...uses.values()];
}
