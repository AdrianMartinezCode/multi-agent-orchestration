import { describe, expect, it } from "vitest";
import { failureChain } from "../src/failure-chain.ts";
import type { Row } from "../src/model.ts";

const rel = (messageId: string, error: string, i: number): Row => ({
  type: "failure",
  at: `2026-12-01T10:00:0${i}.000Z`,
  agent: "architect",
  messageId,
  status: "released",
  error,
});

describe("failureChain", () => {
  it("lists each released attempt of the message in order, with its reason", () => {
    const rows = [
      rel("m1", "API overloaded (529)", 1),
      rel("other", "x", 2),
      rel("m1", "rate limited (429)", 3),
    ];
    expect(failureChain(rows, "m1")).toEqual([
      { n: 1, reason: "API overloaded (529)" },
      { n: 2, reason: "rate limited (429)" },
    ]);
  });

  it("is empty when the page saw no released turn and the store kept none", () => {
    expect(failureChain([], "m1")).toEqual([]);
  });

  it("reads the stored reasons after a reload", () => {
    expect(
      failureChain([], "m1", ["API overloaded (529)", "rate limited (429)"]),
    ).toEqual([
      { n: 1, reason: "API overloaded (529)" },
      { n: 2, reason: "rate limited (429)" },
    ]);
  });

  it("prefers what the page saw live over the stored list", () => {
    expect(failureChain([rel("m1", "live", 1)], "m1", ["stored"])).toEqual([
      { n: 1, reason: "live" },
    ]);
  });
});
