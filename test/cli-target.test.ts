// `evals judge --target <agent>` (ADR 0162): the global parser knows --target.
import { describe, expect, it } from "vitest";
import { parse } from "../src/main/cli-main.ts";

describe("the global CLI options", () => {
  it("accepts --target, as the evals help text lists it", () => {
    const { values, positionals } = parse([
      "evals",
      "judge",
      "--target",
      "scout",
    ]);
    expect(values.target).toBe("scout");
    expect(positionals).toEqual(["evals", "judge"]);
  });
});
