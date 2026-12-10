import { describe, expect, it } from "vitest";
import type { Row } from "../src/model.ts";
import { rowView } from "../src/rows.ts";

const audit = (action: string, args: Record<string, unknown>): Row => ({
  type: "audit",
  at: "2026-12-01T10:00:00.000Z",
  entry: { agent: "builder", action, args, decision: "allow", rule: "r/1" },
});

describe("memory rows", () => {
  it("names the scope and topic a note was saved to", () => {
    const view = rowView(
      audit("remember", { scope: "role", topic: "testing", note: "use pnpm" }),
    );
    expect(view?.head).toEqual([
      "",
      "builder",
      " saved to role memory · testing",
    ]);
    expect(view?.body).toBe("use pnpm");
  });

  it("shows a recall as reading that scope's topic", () => {
    const view = rowView(audit("recall", { scope: "project", topic: "build" }));
    expect(view?.head).toEqual(["", "builder", " read project memory · build"]);
  });

  it("shows a forget as removing a note from that scope's topic", () => {
    const view = rowView(
      audit("forget", { scope: "role", topic: "testing", note: "use pnpm" }),
    );
    expect(view?.head).toEqual([
      "",
      "builder",
      " removed a note from role memory · testing",
    ]);
  });
});
