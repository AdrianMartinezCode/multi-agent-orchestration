import { describe, expect, it } from "vitest";
import { statusOf } from "../src/status.ts";

describe("statusOf", () => {
  it("shows cancelled in either spelling as neutral, not bad", () => {
    for (const state of ["cancelled", "canceled"]) {
      expect(statusOf(state)).toMatchObject({
        label: "cancelled",
        tone: "neutral",
      });
    }
  });

  it("marks failures bad", () => {
    expect(statusOf("failed").tone).toBe("bad");
    expect(statusOf("error").tone).toBe("bad");
  });

  it("says failed for a failure, whichever word the source used", () => {
    expect(statusOf("error").label).toBe("failed");
    expect(statusOf("failed").label).toBe("failed");
    expect(statusOf("broken").label).toBe("broken");
  });

  it("calls released turns retrying, as a warning", () => {
    for (const state of ["released", "retrying"]) {
      expect(statusOf(state)).toMatchObject({
        label: "retrying",
        tone: "warn",
      });
    }
  });

  it("marks finished work ok and live work warn (amber)", () => {
    expect(statusOf("done").tone).toBe("ok");
    expect(statusOf("completed").tone).toBe("ok");
    for (const state of ["running", "thinking", "working"]) {
      expect(statusOf(state).tone).toBe("warn");
    }
  });

  it("says thinking for a running turn and working for a working task", () => {
    expect(statusOf("running").label).toBe("thinking");
    expect(statusOf("thinking").label).toBe("thinking");
    expect(statusOf("working").label).toBe("working");
  });

  it("says needs you when the agent waits for the human", () => {
    for (const state of ["waiting", "input-required"]) {
      expect(statusOf(state)).toMatchObject({
        label: "needs you",
        tone: "accent",
      });
    }
  });

  it("keeps idle neutral and shows an unknown state as it is", () => {
    expect(statusOf("idle").tone).toBe("neutral");
    expect(statusOf("weird")).toMatchObject({
      label: "weird",
      tone: "neutral",
    });
  });

  it("gives every state an icon", () => {
    for (const state of [
      "cancelled",
      "failed",
      "released",
      "done",
      "running",
      "waiting",
      "idle",
      "weird",
    ]) {
      expect(statusOf(state).icon.length).toBeGreaterThan(0);
    }
  });
});
