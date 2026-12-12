import { beforeAll, describe, expect, it } from "vitest";
import { PrologEngine } from "../src/adapters/swipl/engine.ts";

let engine: PrologEngine;
beforeAll(async () => {
  engine = await PrologEngine.start();
});

describe("PrologEngine", () => {
  it("consults rules and answers queries; a failing goal is null", () => {
    engine.consult([
      { name: "basic.pl", text: "parent(ann, bob).\nparent(bob, cy).\n" },
    ]);
    expect(engine.once("parent(ann, X)")).toEqual({ X: "bob" });
    expect(engine.once("parent(P, C)", { C: "cy" })).toEqual({ P: "bob" });
    expect(engine.once("parent(cy, _)")).toBeNull();
  });

  it("re-consulting a file replaces its clauses", () => {
    engine.consult([{ name: "swap.pl", text: "v(1).\n" }]);
    engine.consult([{ name: "swap.pl", text: "v(2).\n" }]);
    expect(engine.once("findall(X, v(X), L)")).toEqual({ L: [2] });
  });

  it("throws on an unknown predicate", () => {
    expect(() => engine.once("no_such_predicate(1)")).toThrow(
      /Unknown procedure: no_such_predicate\/1/,
    );
  });

  it("throws on a syntax error in a consulted file", () => {
    expect(() =>
      engine.consult([{ name: "bad.pl", text: "ok(1).\nbad( :- .\n" }]),
    ).toThrow(/Syntax error/);
  });

  it("rejects a file name that is not a plain .pl name", () => {
    expect(() => engine.consult([{ name: "../x.pl", text: "a." }])).toThrow(
      /bad rules file name/,
    );
  });

  it("keeps a binding with quotes, parentheses and halt as one atom", () => {
    engine.consult([{ name: "echo.pl", text: "echo(X, X).\n" }]);
    const evil = "x'), halt, ('";
    expect(engine.once("echo(V, Out), atom(Out)", { V: evil })).toEqual({
      Out: evil,
    });
    // The engine is still alive.
    expect(engine.once("echo(ok, Out)")).toEqual({ Out: "ok" });
  });

  it("passes numbers and nested lists", () => {
    expect(engine.once("X = V", { V: ["a", 1, ["b c"]] })).toEqual({
      X: ["a", 1, ["b c"]],
    });
  });

  it("assertFacts replaces the previous facts", () => {
    engine.assertFacts([
      { name: "can_message", args: ["planner", "writer"] },
      { name: "bash_prefix", args: ["coder", "git status"] },
    ]);
    expect(engine.once("findall([A, B], can_message(A, B), L)")).toEqual({
      L: [["planner", "writer"]],
    });

    engine.assertFacts([{ name: "can_message", args: ["coder", "planner"] }]);
    expect(engine.once("can_message(planner, writer)")).toBeNull();
    expect(engine.once("can_message(coder, planner)")).not.toBeNull();
    // A predicate missing from the new set is retracted too, and still exists.
    expect(engine.once("bash_prefix(_, _)")).toBeNull();
  });

  it("asserted values with quotes stay data", () => {
    const evil = "a'), halt, ('";
    engine.assertFacts([{ name: "web", args: [evil] }]);
    expect(engine.once("web(X)")).toEqual({ X: evil });
  });
});
