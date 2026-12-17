import { describe, expect, it } from "vitest";
import type { Row } from "../src/model.ts";
import { rowView, toolArgs } from "../src/rows.ts";

const audit = (action: string, args: Record<string, unknown>): Row => ({
  type: "audit",
  at: "2026-12-01T10:00:00.000Z",
  entry: { agent: "ui-lead", action, args, decision: "allow", rule: "r/1" },
});

describe("tool rows", () => {
  it("names the skill a Skill call loads", () => {
    const view = rowView(audit("tool:Skill", { skill: "design:ux-copy" }));
    expect(view?.head).toEqual(["", "ui-lead", " ✓ Skill design:ux-copy"]);
  });

  it("adds a Skill call's arguments after its name", () => {
    expect(toolArgs("Skill", { skill: "audit", args: "the Agents tab" })).toBe(
      "audit the Agents tab",
    );
  });

  it("shows the arguments of a tool with no subject", () => {
    const view = rowView(
      audit("tool:update_task", {
        state: "completed",
        message: "Done: three findings\n\n- one",
      }),
    );
    expect(view?.head).toEqual([
      "",
      "ui-lead",
      " ✓ update_task state: completed · message: Done: three findings …",
    ]);
  });

  it("keeps the subject when a tool has one", () => {
    expect(toolArgs("Bash", { command: "git status", timeout: 5 })).toBe(
      "git status",
    );
  });

  it("clips long values and the whole line", () => {
    const line = toolArgs("create_task", {
      agent: "builder",
      input: "x".repeat(300),
    });
    expect(line.startsWith("agent: builder · input: xxx")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(200);
    expect(line.endsWith("…")).toBe(true);
  });

  it("writes non-text values as JSON and leaves out empty ones", () => {
    expect(toolArgs("x", { ids: [1, 2], note: "", gone: null, on: true })).toBe(
      "ids: [1,2] · on: true",
    );
  });
});
