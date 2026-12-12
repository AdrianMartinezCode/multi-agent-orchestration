import type { TurnStep } from "./core/domain/steps.ts";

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
): { id: string; type: string; args: Record<string, unknown> }[] {
  return steps.flatMap((s) =>
    s.kind === "tool_call" &&
    SUBAGENT_TOOLS.includes(s.name) &&
    s.decision?.decision === "allow" &&
    s.id
      ? [
          {
            id: s.id,
            type: String(s.args.subagent_type ?? "subagent"),
            args: s.args,
          },
        ]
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

/** One subagent that ran: what it was asked and what it did. */
export type SubagentRun = {
  /** The id of the tool call that started it. */
  id: string;
  /** The message whose turn started it. */
  messageId: string;
  type: string;
  description: string;
  prompt: string;
  /** Its replies and tool calls, in order. */
  steps: TurnStep[];
  /** Its last reply's text: what it reported back, as far as the stream shows. */
  report: string;
};

/** The runs of one (agent, subagent type) in a thread's turns, oldest first. */
export function subagentRuns(
  turns: { messageId: string; agent: string; steps: TurnStep[] }[],
  agent: string,
  type: string,
): SubagentRun[] {
  return turns
    .filter((t) => t.agent === agent)
    .flatMap(({ messageId, steps }) =>
      subagentStarts(steps)
        .filter((s) => s.type === type)
        .map((start) => {
          const mine = steps.filter((s) => s.parent === start.id);
          const last = mine.findLast((s) => s.kind === "model_call" && s.text);
          return {
            id: start.id,
            messageId,
            type,
            description: String(start.args.description ?? ""),
            prompt: String(start.args.prompt ?? ""),
            steps: mine,
            report: last?.kind === "model_call" ? (last.text ?? "") : "",
          };
        }),
    );
}
