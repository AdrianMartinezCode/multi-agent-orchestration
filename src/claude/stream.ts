/** The parts of Claude Code's stream-json output the runner uses (ADR 0026). */
export type ClaudeEvent =
  | { kind: "init"; sessionId: string; agentbus: string | undefined }
  | { kind: "assistant"; messageId: string; text: string }
  | {
      kind: "result";
      success: boolean;
      text: string;
      errors: string[];
      sessionId: string | undefined;
    };

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * One stdout line → an event, or null for lines the runner ignores (hooks,
 * thinking, rate limits, tool results, unknown types). Throws on non-JSON.
 */
export function parseLine(line: string): ClaudeEvent | null {
  if (line.trim() === "") return null;
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    throw new Error(`claude printed a non-JSON line: ${line.slice(0, 200)}`);
  }
  if (!isRecord(data)) return null;

  if (data.type === "system" && data.subtype === "init") {
    const sessionId = str(data.session_id);
    if (!sessionId) return null;
    const servers = Array.isArray(data.mcp_servers) ? data.mcp_servers : [];
    const agentbus = servers.find(
      (s): s is Json => isRecord(s) && s.name === "agentbus",
    );
    return { kind: "init", sessionId, agentbus: str(agentbus?.status) };
  }

  if (data.type === "assistant" && isRecord(data.message)) {
    // Sub-agent messages carry their parent tool call; only the main agent counts.
    if (data.parent_tool_use_id) return null;
    const messageId = str(data.message.id) ?? "";
    const content = Array.isArray(data.message.content)
      ? data.message.content
      : [];
    const text = content
      .filter((c): c is Json => isRecord(c) && c.type === "text")
      .map((c) => str(c.text) ?? "")
      .join("\n");
    return { kind: "assistant", messageId, text };
  }

  if (data.type === "result") {
    const errors = Array.isArray(data.errors)
      ? data.errors.filter((e): e is string => typeof e === "string")
      : [];
    return {
      kind: "result",
      success: data.subtype === "success" && data.is_error !== true,
      text: str(data.result) ?? "",
      errors,
      sessionId: str(data.session_id),
    };
  }
  return null;
}
