import { describe, expect, it } from "vitest";
import { handsTo, takesFrom } from "../src/components/AgentBoard.tsx";

describe("task routes on agent cards (ADR 0104)", () => {
  it("says who may hand the agent a task in words", () => {
    expect(takesFrom(["*"])).toBe("anyone");
    expect(takesFrom(["human", "external:*"])).toBe("you, outside sessions");
    expect(takesFrom(["lead", "external:term"])).toBe("lead, external:term");
    expect(takesFrom([])).toBe("nobody");
    expect(takesFrom(undefined)).toBe("nobody");
  });

  it("lists who the agent may hand tasks to, or any agent when that is all of them", () => {
    expect(handsTo(["builder", "reviewer"], ["builder", "reviewer"])).toBe(
      "any agent",
    );
    expect(handsTo(["builder"], ["builder", "reviewer"])).toBe("builder");
    expect(handsTo([], ["builder"])).toBe("nobody");
    expect(handsTo([], [])).toBe("nobody");
  });
});
