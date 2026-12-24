import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import {
  type GateResult,
  type StepDecision,
  stepDecision,
} from "../src/core/domain/gate.ts";
import { Harness, send, text } from "./harness.ts";

const BIG: GateResult = {
  decision: "deny",
  rule: "deny_test/1",
  detail: {
    base: { decision: "deny", rule: "deny_test/1" },
    layer: "decide_rule",
    facts: ["agent(planner)"],
    rulesVersion: "v1",
    term: "send_message(planner, writer)",
    trace: "x".repeat(1024 * 1024),
  },
};

describe("stepDecision", () => {
  it("keeps only the decision and the rule", () => {
    const d = stepDecision(BIG);
    expect(d).toEqual({ decision: "deny", rule: "deny_test/1" });
    expect(Object.keys(d).sort()).toEqual(["decision", "rule"]);
  });

  it("a whole GateResult is not a StepDecision", () => {
    // @ts-expect-error detail?: never rejects a gate result with its detail
    const bad: StepDecision = BIG;
    expect(bad).toBe(BIG);
  });
});

describe("a turn with a traced deny", () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness();
  });
  afterEach(() => h.cleanup());

  it("stores and announces the decision without its detail", async () => {
    const events = new EventBus();
    const seen: LiveEvent[] = [];
    events.subscribe((e) => seen.push(e));
    const { runner } = h.setup(
      {
        planner: [[send("writer", "draft it")], [text("Done.")]],
      },
      {
        events,
        // Only the tool call is denied; the dispatcher's turn check passes.
        gate: (real) => async (input) =>
          input.action.kind === "send_message" ? BIG : real(input),
      },
    );
    const trigger = h.fromHuman("planner", "write a haiku");
    await runner.runOnce();

    const step = h.store.steps
      .forMessage(trigger.id)
      .find((s) => s.kind === "tool_call");
    expect(step).toMatchObject({
      kind: "tool_call",
      decision: { decision: "deny", rule: "deny_test/1" },
    });
    if (step?.kind === "tool_call") {
      expect(step.decision).toEqual({ decision: "deny", rule: "deny_test/1" });
    }

    const db = new Database(h.dbPath, { readonly: true });
    const row = db
      .prepare(
        "SELECT data_json FROM turn_steps WHERE message_id = ? AND kind = 'tool_call'",
      )
      .get(trigger.id) as { data_json: string };
    db.close();
    expect(row.data_json.length).toBeLessThan(4096);

    const result = seen.find((e) => e.type === "tool_result");
    expect(result).toBeDefined();
    if (result?.type === "tool_result") {
      expect(result.decision).toEqual({
        decision: "deny",
        rule: "deny_test/1",
      });
      expect(result.decision).not.toHaveProperty("detail");
    }
  });
});
