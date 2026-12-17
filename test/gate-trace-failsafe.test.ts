// Tracing never changes a decision: a tracer that throws or answers otherwise
// than the plain gate leaves the plain answer standing with no trace, and an
// error in the plain path is rules_error/0 as before.
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTrace } from "../src/adapters/swipl/trace-query.ts";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";
import { probeRules } from "./trace-gate.ts";

vi.mock("../src/adapters/swipl/trace-query.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/swipl/trace-query.ts")
    >();
  return { ...real, runTrace: vi.fn(real.runTrace) };
});

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

const real = vi.mocked(runTrace).getMockImplementation();

afterEach(() => {
  if (real) vi.mocked(runTrace).mockImplementation(real);
});

describe("a trace never changes the decision", () => {
  const fx = ruleFixture();
  const logged = () =>
    vi
      .mocked(process.stderr.write)
      .mock.calls.map((c) => String(c[0]))
      .join("");

  it("returns the plain answer and logs trace_error when the tracer throws", async () => {
    vi.mocked(runTrace).mockImplementation(() => {
      throw new Error("boom");
    });
    const r = await fx.gateResult("builder", bash("git status"));
    expect(r).toMatchObject({ decision: "allow", rule: "bash_allowed/2" });
    expect(r.detail?.trace).toBeUndefined();
    expect(logged()).toContain("gate: trace_error");
  });

  it("drops a trace whose answer differs, and logs trace_invalid", async () => {
    vi.mocked(runTrace).mockImplementation(() => ({
      decision: "deny",
      rule: "other/0",
      raw: { rows: [], steps: [], truncated: 0 },
    }));
    const r = await fx.gateResult("builder", bash("git status"));
    expect(r).toMatchObject({ decision: "allow", rule: "bash_allowed/2" });
    expect(r.detail?.trace).toBeUndefined();
    expect(logged()).toContain("gate: trace_invalid");
  });

  it("is rules_error/0 when the rules do not load, with no trace", async () => {
    fx.agentRules("builder", "restrict( :- .\n");
    const r = await fx.gateResult("builder", bash("git status"));
    expect(r).toMatchObject({ decision: "deny", rule: "rules_error/0" });
    expect(r.detail?.layer).toBe("error");
    expect(r.detail?.trace).toBeUndefined();
  });

  it("shows where the rules threw: deny rules_error/0 with the error in the trace", async () => {
    const rules = probeRules(
      "decide_rule(_, tool(_, bash(_, 'probe boom')), allow, 'x/0') :- throw(oops).",
      "",
    );
    const { result, trace } = await fx.traced(
      "builder",
      bash("probe boom"),
      {},
      { rulesDir: rules },
    );
    expect(result).toMatchObject({ decision: "deny", rule: "rules_error/0" });
    expect(result.detail?.layer).toBe("error");
    expect(trace.error?.term).toBe("oops");
    expect(trace.error?.at?.pred).toBe("decide_rule/4");
    expect(trace.error?.nodeId).toBeGreaterThan(0);
  });

  it("traces by mode: none when off, only asks and denials for non_allow", async () => {
    const allow = bash("git status");
    const deny = bash("rm -rf /");
    const trace = async (action: Action, mode: "off" | "non_allow" | "all") =>
      (await fx.gateResult("builder", action, { mode })).detail?.trace;
    expect(await trace(allow, "off")).toBeUndefined();
    expect(await trace(allow, "non_allow")).toBeUndefined();
    expect(await trace(deny, "non_allow")).toBeDefined();
    expect(await trace(allow, "all")).toBeDefined();
  });
});
