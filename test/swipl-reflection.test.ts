// What the gate tracer (rules/core/trace.pl) needs from swipl-wasm: clause
// references with file and line, clause numbers, exact cut scope, module
// imports, term parsing, and the shapes `once()` hands back. A regression
// guard: if a swipl-wasm upgrade drops one, this names it.
import { afterAll, describe, expect, it } from "vitest";
import { engine } from "./prolog.ts";

const PROBE = [
  "% probe",
  ":- dynamic dyn/1.",
  "p(1).",
  "p(2) :- true.",
  "",
  "p(3) :- true, true.",
  "q(X, Y) :- p(X), Y = X.",
  "",
].join("\n");

const MODULE_PROBE = [
  ":- dynamic uses/1.",
  ":- multifile restrict/3.",
  "restrict(a, deny, one).",
  "restrict(b, ask, two).",
  "",
].join("\n");

const one = (goal: string, bindings = {}) => {
  const answer = engine.once(goal, bindings);
  if (!answer) throw new Error(`goal failed: ${goal}`);
  return answer;
};

afterAll(() => {
  engine.consult([{ name: "probe_reflect.pl", text: "" }]);
  engine.consultAgent("probe", [{ name: "r.pl", text: "" }]);
  engine.consultTeam("probe", [{ name: "r.pl", text: "" }]);
});

describe("swipl-wasm reflection used by the gate tracer", () => {
  engine.consult([{ name: "probe_reflect.pl", text: PROBE }]);
  engine.consultAgent("probe", [{ name: "r.pl", text: MODULE_PROBE }]);
  engine.consultTeam("probe", [{ name: "r.pl", text: MODULE_PROBE }]);

  it("gives a clause its file and line in the core folder", () => {
    const a = one(
      "findall([F, L], (clause(p(_), _, R), clause_property(R, file(F)), clause_property(R, line_count(L))), Rows)",
    );
    expect(a.Rows).toEqual([
      ["/rules/probe_reflect.pl", 3],
      ["/rules/probe_reflect.pl", 4],
      ["/rules/probe_reflect.pl", 6],
    ]);
  });

  it.each([
    ["agent:probe", "/agents/probe/r.pl"],
    ["team:probe", "/teams/probe/r.pl"],
  ])("gives a clause its file and line in module %s", (module, path) => {
    const a = one(
      "findall([F, L], (clause(M:restrict(_, _, _), _, R), clause_property(R, file(F)), clause_property(R, line_count(L))), Rows)",
      { M: module },
    );
    expect(a.Rows).toEqual([
      [path, 3],
      [path, 4],
    ]);
  });

  it("counts clauses with nth_clause/3, both ways", () => {
    const a = one(
      "findall(I, nth_clause(user:p(_), I, _), Is), nth_clause(user:p(_), 2, R), clause(user:p(N), _, R)",
    );
    expect(a.Is).toEqual([1, 2, 3]);
    expect(a.N).toBe(2);
    const b = one(
      "clause(user:p(_), _, R), clause(user:p(X), _, R), X == 3, nth_clause(user:p(_), I, R)",
    );
    expect(b.I).toBe(3);
  });

  it("cuts to a choice point taken before the clauses, through a catch/3", () => {
    const a = one(
      "findall(X, ( prolog_current_choice(Ch), clause(user:p(X), _), catch(( X >= 1, prolog_cut_to(Ch) ), _, true) ), Xs)",
    );
    expect(a.Xs).toEqual([1]);
  });

  it("keeps a choice point made after the one cut to", () => {
    const a = one(
      "findall([X, Y], ( prolog_current_choice(Ch), clause(user:p(X), _), prolog_cut_to(Ch), ( Y = a ; Y = b ) ), Xs)",
    );
    expect(a.Xs).toEqual([
      [1, "a"],
      [1, "b"],
    ]);
  });

  it("tells where a predicate comes from", () => {
    const a = one(
      "predicate_property(user:member(_, _), imported_from(I)), predicate_property(user:atom_length(_, _), built_in), predicate_property(user:q(_, _), number_of_clauses(N))",
    );
    expect(a.I).toBe("lists");
    expect(a.N).toBe(1);
    const b = one(
      "\\+ predicate_property(user:p(_), imported_from(_)), predicate_property(user:dyn(_), dynamic)",
    );
    expect(b).toEqual({});
  });

  it("parses a term with variable names", () => {
    const a = one(
      "term_string(T, 'foo(Agent, _, Cmd)', [variable_names(Vs)]), length(Vs, N), T = foo(A, _, C), Vs = [_=A0, _=C0], A0 == A, C0 == C",
    );
    expect(a.N).toBe(2);
  });

  it("reads clauses with variable_names and the line they start on", () => {
    const a = one(
      "setup_call_cleanup(open('/rules/probe_reflect.pl', read, S), ( repeat, read_term(S, T, [term_position(P), variable_names(Vs)]), ( T = (q(_, _) :- _) ; T == end_of_file ), ! ), close(S)), stream_position_data(line_count, P, Line), findall(Name, member(Name=_, Vs), Names)",
    );
    expect(a.Line).toBe(7);
    expect(a.Names).toEqual(["X", "Y"]);
  });

  it("returns atoms as strings, Prolog strings as objects, an empty list as []", () => {
    const a = one(
      "format(atom(S), '~q', ['git push']), Rows = [[n, 1, S, []], [p, 2, x, 7]]",
    );
    expect(a.Rows).toEqual([
      ["n", 1, "'git push'", []],
      ["p", 2, "x", 7],
    ]);
  });
});
