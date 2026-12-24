import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLine } from "../src/adapters/claude/stream.ts";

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
  it("reads a result that stopped on a refusal as a failure (ADR 0177)", () => {
    expect(
      parseLine(
        '{"type":"result","subtype":"success","is_error":false,"stop_reason":"refusal","result":"","session_id":"s"}',
      ),
    ).toMatchObject({ kind: "result", success: false, reason: "refusal" });
  });

  it("reads why the model refused when no other model took over (ADR 0177)", () => {
    const line = (extra: object) =>
      parseLine(
        JSON.stringify({
          type: "system",
          subtype: "model_refusal_no_fallback",
          original_model: "claude-opus-5-6",
          ...extra,
        }),
      );
    expect(
      line({ api_refusal_category: "cyber", api_refusal_explanation: "Why." }),
    ).toEqual({
      kind: "refused",
      notice: "claude-opus-5-6 refused the request (cyber): Why.",
    });
    expect(line({ api_refusal_category: null })).toEqual({
      kind: "refused",
      notice: "claude-opus-5-6 refused the request",
    });
  });

  it("reads an error result with its errors", () => {
    expect(
      parseLine(
        '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"s","errors":["No conversation found with session ID: s"]}',
      ),
    ).toEqual({
      kind: "result",
      reason: "error_during_execution",
      success: false,
      text: "",
      errors: ["No conversation found with session ID: s"],
      sessionId: "s",
      models: {},
    });
  });

  // Shapes recorded from Claude Code 2.1.333 (ADR 0053), trimmed.
  it("reads a reply's usage and model, and the result's totals per model", () => {
    expect(
      parseLine(
        '{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m","model":"claude-opus-5-5","content":[],"usage":{"input_tokens":2,"cache_creation_input_tokens":536,"cache_read_input_tokens":19278,"output_tokens":4,"service_tier":"standard"}}}',
      ),
    ).toEqual({
      kind: "assistant",
      messageId: "m",
      text: "",
      model: "claude-opus-5-5",
      usage: { input: 2, cacheRead: 19278, cacheWrite: 536, output: 4 },
    });
    expect(
      parseLine(
        '{"type":"result","subtype":"success","is_error":false,"result":"ok","session_id":"s","total_cost_usd":0.1486,"duration_ms":6558,"modelUsage":{"claude-opus-5-5":{"inputTokens":8,"outputTokens":449,"cacheReadInputTokens":43758,"cacheCreationInputTokens":21522,"costUSD":0.1486,"contextWindow":1000000}}}',
      ),
    ).toMatchObject({
      kind: "result",
      costUsd: 0.1486,
      durationMs: 6558,
      models: {
        "claude-opus-5-5": {
          input: 8,
          cached: 65280,
          output: 449,
          contextWindow: 1000000,
        },
      },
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

  it("reads task_started and task_notification, ignores the other task updates", () => {
    expect(
      parseLine(
        '{"type":"system","subtype":"task_started","task_id":"a5f4","tool_use_id":"toolu_A","description":"Run cat a.txt","subagent_type":"general-purpose","is_backgrounded":false,"spawn_depth":1,"task_type":"local_agent"}',
      ),
    ).toEqual({
      kind: "task_started",
      taskId: "a5f4",
      toolUseId: "toolu_A",
      type: "general-purpose",
      description: "Run cat a.txt",
    });
    expect(
      parseLine(
        '{"type":"system","subtype":"task_notification","task_id":"a5f4","tool_use_id":"toolu_A","status":"completed","output_file":"","summary":"Read a.txt"}',
      ),
    ).toEqual({
      kind: "task_done",
      taskId: "a5f4",
      status: "completed",
      summary: "Read a.txt",
    });
    for (const subtype of ["task_progress", "task_updated"]) {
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
