import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLine } from "../src/claude/stream.ts";

// Real output of `claude -p --output-format stream-json --verbose` (2.1.333) from
// the E3 probe, with local paths replaced and thinking blocks removed.
const FIXTURE = readFileSync(
  join(import.meta.dirname, "fixtures", "claude-stream.jsonl"),
  "utf8",
)
  .trim()
  .split("\n");

describe("parseLine on real output", () => {
  const events = FIXTURE.map(parseLine).filter((e) => e !== null);

  it("reads the session id and agentbus status from init", () => {
    expect(events[0]).toEqual({
      kind: "init",
      sessionId: "09a84495-f259-43d7-bccc-3388c4b0d79c",
      agentbus: "connected",
    });
  });

  it("reads every assistant line, several per API reply", () => {
    const assistant = events.filter((e) => e.kind === "assistant");
    const replies = new Set(assistant.map((e) => e.messageId));
    expect(assistant.length).toBeGreaterThanOrEqual(replies.size);
    expect(replies.size).toBe(7);
  });

  it("reads the final result", () => {
    const result = events.at(-1);
    expect(result).toMatchObject({ kind: "result", success: true, errors: [] });
    expect(result?.kind === "result" && result.text).toContain(
      "denied by bash_allowed",
    );
  });

  it("ignores hooks, thinking, rate limits and tool results", () => {
    expect(events.length).toBeLessThan(FIXTURE.length);
    expect(parseLine('{"type":"rate_limit_event"}')).toBeNull();
    expect(parseLine('{"type":"system","subtype":"hook_started"}')).toBeNull();
    expect(parseLine("")).toBeNull();
  });
});

describe("parseLine edge cases", () => {
  it("reads an error result with its errors", () => {
    expect(
      parseLine(
        '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"s","errors":["No conversation found with session ID: s"]}',
      ),
    ).toEqual({
      kind: "result",
      success: false,
      text: "",
      errors: ["No conversation found with session ID: s"],
      sessionId: "s",
    });
  });

  // Shapes recorded from Claude Code 2.1.333 (ADR 0048), trimmed.
  it("keeps a subagent's reply with its parent tool call", () => {
    expect(
      parseLine(
        '{"type":"assistant","parent_tool_use_id":"toolu_A","message":{"id":"m","content":[{"type":"text","text":"Looking."},{"type":"tool_use","id":"toolu_B","name":"Bash","input":{"command":"cat a.txt"}}]}}',
      ),
    ).toEqual({
      kind: "assistant",
      messageId: "m",
      text: "Looking.",
      parent: "toolu_A",
    });
    expect(
      parseLine(
        '{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m","content":[]}}',
      ),
    ).toEqual({ kind: "assistant", messageId: "m", text: "" });
  });

  it("reads task_started and ignores the other task updates", () => {
    expect(
      parseLine(
        '{"type":"system","subtype":"task_started","task_id":"a5f4","tool_use_id":"toolu_A","description":"Run cat a.txt","subagent_type":"general-purpose","is_backgrounded":false,"spawn_depth":1,"task_type":"local_agent"}',
      ),
    ).toEqual({ kind: "task_started", taskId: "a5f4", toolUseId: "toolu_A" });
    for (const subtype of [
      "task_progress",
      "task_updated",
      "task_notification",
    ]) {
      expect(
        parseLine(
          `{"type":"system","subtype":"${subtype}","task_id":"a5f4","tool_use_id":"toolu_A"}`,
        ),
      ).toBeNull();
    }
  });

  it("throws on a non-JSON line", () => {
    expect(() => parseLine("Error: something")).toThrow(/non-JSON line/);
  });
});
