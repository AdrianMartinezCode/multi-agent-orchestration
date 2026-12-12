// What a Claude session did with agentbus, read from its own transcript
// (ADR 0124). In the desktop app a Code session's agentbus calls can be
// served by a bridge that sends no session id, so the Stop hook reads the
// session's `create_task`, `subscribe` and `unsubscribe` calls here and
// hands them to the server under the session it knows.
import { closeSync, openSync, readSync, statSync } from "node:fs";

export type TranscriptClaim = {
  subscribe: { target: string; level?: "actionable" | "all" }[];
  unsubscribe: string[];
};

const TOOL = /^mcp__agentbus[\w-]*__(create_task|subscribe|unsubscribe)$/;

type Block = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
};

const resultText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((c) => (typeof c?.text === "string" ? (c.text as string) : ""))
          .join("")
      : "";

/** The agentbus calls in transcript lines that succeeded, oldest first. */
export function claimsFrom(lines: string[]): TranscriptClaim {
  const calls = new Map<
    string,
    { tool: string; input: Record<string, unknown> }
  >();
  const out: TranscriptClaim = { subscribe: [], unsubscribe: [] };
  for (const line of lines) {
    let entry: { type?: string; message?: { content?: unknown } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    // Only the conversation; request blobs repeat the same blocks.
    if (entry.type !== "assistant" && entry.type !== "user") continue;
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content as Block[]) {
      if (b.type === "tool_use" && b.id && b.name) {
        const m = TOOL.exec(b.name);
        if (m?.[1]) calls.set(b.id, { tool: m[1], input: b.input ?? {} });
        continue;
      }
      if (b.type !== "tool_result" || !b.tool_use_id || b.is_error) continue;
      const call = calls.get(b.tool_use_id);
      if (!call) continue;
      const text = resultText(b.content);
      if (text.startsWith("error:")) continue;
      if (call.tool === "create_task") {
        try {
          const id = (JSON.parse(text) as { task_id?: unknown }).task_id;
          if (typeof id === "string") {
            out.subscribe.push({ target: `task:${id}` });
          }
        } catch {
          // Not a task result.
        }
      } else if (typeof call.input.target === "string") {
        if (call.tool === "subscribe") {
          out.subscribe.push({
            target: call.input.target,
            ...(call.input.level === "all" && { level: "all" as const }),
          });
        } else {
          out.unsubscribe.push(call.input.target);
        }
      }
    }
  }
  return out;
}

/**
 * Complete lines of a file from byte `offset`, and the offset after the last
 * one. A file shorter than `offset` was replaced: it is read from the start.
 */
export function linesSince(
  path: string,
  offset: number,
): { lines: string[]; next: number } {
  const size = statSync(path).size;
  const from = size < offset ? 0 : offset;
  if (size === from) return { lines: [], next: from };
  const buf = Buffer.alloc(size - from);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, buf.length, from);
  } finally {
    closeSync(fd);
  }
  const end = buf.lastIndexOf(0x0a);
  if (end < 0) return { lines: [], next: from };
  return {
    lines: buf.subarray(0, end).toString("utf8").split("\n"),
    next: from + end + 1,
  };
}
