import { describe, expect, it } from "vitest";
import {
  LIKENESS_LIMIT,
  likeness,
} from "../../../src/features/skills/domain/model/skill-similarity.ts";

describe("likeness", () => {
  it("has a limit of 0.6", () => {
    expect(LIKENESS_LIMIT).toBe(0.6);
  });

  it("is the shared distinct words over all distinct words", () => {
    expect(likeness("alpha beta gamma", "beta gamma delta")).toBe(0.5);
  });

  it("counts a repeated word once", () => {
    expect(likeness("alpha alpha beta", "alpha beta beta")).toBe(1);
  });

  it("ignores case and punctuation", () => {
    expect(likeness("Review, DIFF: tests!", "review diff tests.")).toBe(1);
  });

  it("leaves very common English words out", () => {
    const wordy = "When to review the diff of a branch, and test it";
    expect(likeness(wordy, "review diff branch test")).toBe(1);
  });

  it("leaves the s of a possessive out", () => {
    expect(likeness("reviewer's diff", "reviewer diff")).toBe(1);
  });

  it.each([
    ["", "review"],
    ["review", ""],
    ["", ""],
    ["the a of", "the a of"],
    ["!!!", "review"],
  ])("is 0 when a side has no word: %j and %j", (a, b) => {
    expect(likeness(a, b)).toBe(0);
  });
});
