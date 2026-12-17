// What a caller types never reaches the gate unchecked: syntax errors give the
// column, a term that is not an action shape is refused, and facts outside the
// whitelist are refused.
import { describe, expect, it } from "vitest";
import {
  ActionInputError,
  checkAction,
  DECISION_FACTS,
  parseFact,
} from "../src/adapters/swipl/action-parse.ts";
import { actionTerm } from "../src/adapters/swipl/facts.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { casesFor, specs } from "./rules-golden-cases.ts";

new PrologRules(engine, RULES_DIR).load();

const refused = (text: string) => {
  try {
    checkAction(engine, text);
  } catch (e) {
    if (e instanceof ActionInputError) return e.body;
    throw e;
  }
  return undefined;
};

describe("checkAction", () => {
  it("accepts the documented shapes", () => {
    for (const t of [
      "tool('Bash',bash('git push','git push'))",
      "send(builder)",
      "turn",
      "tool('Read',read('/a','/b'))",
      "tool(x,none)",
      "list_tasks(mine)",
    ]) {
      expect(refused(t)).toBeUndefined();
    }
  });

  it("reports the column of a syntax error", () => {
    const body = refused("tool('Bash',bash('ls'");
    expect(body?.error).toBe("syntax");
    expect(body).toHaveProperty("column");
    expect((body as { column: number }).column).toBeGreaterThan(1);
  });

  it("refuses terms that are not actions, so they never reach call/1", () => {
    for (const t of [
      "halt",
      "shell(rm)",
      "tool(X,none)",
      "tool(x,bash(a))",
      "send(f(x))",
      "(a,b)",
      "42",
      "",
    ]) {
      expect(refused(t)?.error, t).toBe("action");
    }
  });

  it("accepts the action of every golden case", () => {
    const texts = new Set<string>();
    for (const spec of specs) {
      for (const [, make] of casesFor(spec.id)) {
        const input = { agent: spec.id, spec, ...make(spec) } as GateInput;
        const found = engine.once(
          "action_term(L, A), format(atom(T), '~q', [A])",
          { L: actionTerm(input) },
        );
        texts.add(String(found?.T));
      }
    }
    expect(texts.size).toBeGreaterThan(20);
    for (const t of texts) expect(refused(t), t).toBeUndefined();
  });
});

describe("parseFact", () => {
  it("parses a whitelisted fact", () => {
    expect(parseFact(engine, "thread_hops(3)", DECISION_FACTS)).toEqual({
      name: "thread_hops",
      args: [3],
    });
    expect(parseFact(engine, "tainted", DECISION_FACTS)).toEqual({
      name: "tainted",
      args: [],
    });
  });

  it("refuses other predicates, variables and syntax errors", () => {
    for (const t of ["halt", "agent(x)", "thread_hops(X)", "tainted(", "3"]) {
      expect(() => parseFact(engine, t, DECISION_FACTS), t).toThrow(
        ActionInputError,
      );
    }
  });
});
