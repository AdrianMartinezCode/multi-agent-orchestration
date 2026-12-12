import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import type { Gate } from "../src/ports/gate.ts";
import { Harness, lastToolResult, send, text } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** planner and writer answer every message by messaging the other. */
const pingPong: Record<string, FakeScript> = {
  planner: (req) =>
    lastToolResult(req.messages) ? [text("ok")] : [send("writer", "ping")],
  writer: (req) =>
    lastToolResult(req.messages) ? [text("ok")] : [send("planner", "pong")],
};

/** Answers `turn` with `result`, everything else with the real gate. */
const turnIs =
  (result: Awaited<ReturnType<Gate>>) =>
  (real: Gate): Gate =>
  async (input) =>
    input.action.kind === "turn" ? result : real(input);

const audits = () =>
  h.store.log().flatMap((r) => (r.type === "audit" ? [r.entry] : []));

describe("limits", () => {
  it("stops a ping-pong at the hop limit and goes idle", async () => {
    const { runner } = h.setup(pingPong);
    h.fromHuman("planner", "start");
    const { stopped, turns } = await runner.runUntilIdle();
    expect(stopped).toBe("idle");
    // Hops 0..10 each get a turn; the send from hop 10 is denied.
    expect(turns).toBe(11);
    expect(audits().at(-1)).toMatchObject({
      action: "send_message",
      decision: "deny",
      rule: "hop_limit/1",
    });
  });

  it("keeps maxTurns as a guard for tests", async () => {
    const { runner } = h.setup(pingPong);
    h.fromHuman("planner", "start");
    expect(await runner.runUntilIdle({ maxTurns: 3 })).toEqual({
      turns: 3,
      stopped: "max_turns",
    });
  });

  it("fails a message whose turn is denied, with an audit row", async () => {
    const { runner, outcomes } = h.setup(
      { planner: [[text("never")]] },
      { gate: turnIs({ decision: "deny", rule: "turn_limit/1" }) },
    );
    const msg = h.fromHuman("planner", "hi");
    expect(await runner.runOnce()).toBe("worked");
    expect(h.store.get(msg.id)).toMatchObject({
      status: "failed",
      lastError: "denied by turn_limit",
    });
    expect(outcomes[0]?.status).toBe("failed");
    expect(audits()).toEqual([
      expect.objectContaining({
        action: "turn",
        decision: "deny",
        rule: "turn_limit/1",
        messageId: msg.id,
      }),
    ]);
  });

  it("pauses on rules_error: the message stays queued, attempts unchanged", async () => {
    const { runner, outcomes } = h.setup(
      { planner: [[text("never")]] },
      { gate: turnIs({ decision: "deny", rule: "rules_error/0" }) },
    );
    const msg = h.fromHuman("planner", "hi");
    expect(await runner.runOnce()).toBe("paused");
    expect(await runner.runUntilIdle()).toEqual({
      turns: 0,
      stopped: "paused",
    });
    expect(h.store.get(msg.id)).toMatchObject({
      status: "queued",
      attempts: 0,
    });
    expect(outcomes).toEqual([]);
    expect(audits()).toEqual([]);
  });

  it("counts committed turns per thread", async () => {
    const { runner } = h.setup({
      planner: [[text("one")], [text("two")]],
    });
    h.fromHuman("planner", "a");
    h.fromHuman("planner", "b");
    await runner.runUntilIdle();
    expect(h.store.threadTurns("t1")).toBe(2);
    expect(h.store.threadTurns("other")).toBe(0);
  });
});
