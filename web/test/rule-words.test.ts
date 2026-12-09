import { describe, expect, it } from "vitest";
import { ruleWords } from "../src/rule-words.ts";

const TAINTED =
  "This thread read untrusted web content, so pushes need your OK.";

describe("ruleWords", () => {
  it("explains risky_in_tainted_thread with or without its arity", () => {
    expect(ruleWords("risky_in_tainted_thread/2")).toBe(TAINTED);
    expect(ruleWords("risky_in_tainted_thread")).toBe(TAINTED);
  });

  it("shows an unknown rule by name, without its arity", () => {
    expect(ruleWords("some_rule/3")).toBe("some_rule");
  });
});
