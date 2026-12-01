import type { AgentSpec, ChatMessage, Envelope } from "./types.ts";

/** How many earlier thread messages go into the context. */
export const HISTORY_LIMIT = 20;

/** The system message: the agent's own prompt, who it is, whom it can reach, its memory. */
export function systemMessage(spec: AgentSpec): string {
  const reachable = spec.canMessage.length
    ? spec.canMessage.map((id) => `\`${id}\``).join(", ")
    : "nobody";
  const parts = [
    spec.systemPrompt,
    [
      "## Runtime",
      `You are agent \`${spec.id}\` (${spec.name}). You can send messages to: ${reachable}.`,
      "Use the send_message tool to talk to another agent. Your plain text reply ends your turn and is recorded in the log, where the human reads it.",
      "The `[from x]` and `[to x]` prefixes in the conversation are added by the runtime. Writing them in your text sends nothing; only send_message delivers a message.",
    ].join("\n"),
  ];
  if (spec.memory.trim()) parts.push(`## Memory\n${spec.memory.trim()}`);
  return parts.join("\n\n");
}

function render(msg: Envelope, self: string): ChatMessage {
  return msg.from === self
    ? { role: "assistant", content: `[to ${msg.to}] ${msg.body}` }
    : { role: "user", content: `[from ${msg.from}] ${msg.body}` };
}

/**
 * Rebuilt from the store on every model call (architecture § Context):
 * system prompt + memory, earlier messages in the thread, then the trigger.
 */
export function buildContext(
  spec: AgentSpec,
  history: Envelope[],
  trigger: Envelope,
): ChatMessage[] {
  const earlier = history.filter(
    (m) => m.id !== trigger.id && m.createdAt <= trigger.createdAt,
  );
  return [
    { role: "system", content: systemMessage(spec) },
    ...earlier.map((m) => render(m, spec.id)),
    render(trigger, spec.id),
  ];
}
