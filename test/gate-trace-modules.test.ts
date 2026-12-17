// The trace of team and agent rules: their module, the clause refs in the repo
// layout, the layer steps with candidates, floor and lock, and the names of
// head variables from the source.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";
import { nodes, probeRules } from "./trace-gate.ts";

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

describe("the trace of team and agent rules", () => {
  const fx = ruleFixture();

  it("shows a team rule/4 that loosens: module, clause, candidates, floor and lock", async () => {
    fx.teamRules("rule(tool(_, bash(_, ls)), allow, default, allow_ls).\n");
    const { result, trace } = await fx.traced("builder", bash("ls"));
    expect(result).toMatchObject({
      decision: "allow",
      rule: "team:t:allow_ls[loosens:bash_allowed/2]",
    });
    expect(result.detail?.layer).toBe("team");
    expect(trace.steps.map((s) => s.step)).toEqual([
      "decide_rule",
      "team",
      "agent",
      "taint",
      "grant",
    ]);
    const [rule, team, agent] = trace.steps;
    expect(rule?.out).toEqual({ decision: "deny", rule: "bash_allowed/2" });
    expect(team).toMatchObject({
      in: { decision: "deny", rule: "bash_allowed/2" },
      out: {
        decision: "allow",
        rule: "team:t:allow_ls[loosens:bash_allowed/2]",
      },
      changed: true,
      applied: true,
    });
    expect(team?.level).toMatchObject({
      module: "team:t",
      floor: ["allow", "allow"],
      lock: [false, false],
      loosens: "bash_allowed/2",
    });
    expect(team?.level?.candidates).toEqual([
      expect.objectContaining({
        name: "team:t:allow_ls",
        kind: "general",
        via: "rule",
      }),
    ]);
    expect(team?.level?.chosen?.name).toBe("team:t:allow_ls");
    expect(team?.clause).toMatchObject({
      file: "teams/t/rules/own.pl",
      line: 1,
      origin: "team:t",
    });
    expect(agent).toMatchObject({ changed: false, applied: false });
    const member = nodes(trace).find((n) => n.pred === "rule/4");
    expect(member?.module).toBe("team:t");
  });

  it("shows an agent restrict/3 with its module and clause", async () => {
    fx.agentRules(
      "builder",
      "restrict(tool(_, bash(_, 'git status')), deny, no_status).\n",
    );
    const { result, trace } = await fx.traced("builder", bash("git status"));
    expect(result).toMatchObject({
      decision: "deny",
      rule: "builder:no_status",
    });
    expect(result.detail?.layer).toBe("agent");
    const agent = trace.steps[2];
    expect(agent?.level?.module).toBe("agent:builder");
    expect(agent?.level?.candidates[0]).toMatchObject({
      via: "restrict",
      kind: "tighten",
      decision: "deny",
      clause: { file: "agents/builder/rules/own.pl", origin: "agent:builder" },
    });
    expect(agent?.clause?.line).toBe(1);
    const restricts = nodes(trace).filter((n) => n.pred === "restrict/3");
    expect(restricts.map((n) => n.module)).toContain("agent:builder");
  });

  it("follows uses/1 into the library rule lib_restrict/5", async () => {
    fx.agentRules("builder", "uses(no_verify_skip).\n");
    const { result, trace } = await fx.traced(
      "builder",
      bash("git commit --no-verify -m x"),
    );
    expect(result.decision).toBe("deny");
    const lib = nodes(trace).find((n) => n.pred === "lib_restrict/5");
    expect(lib?.result).toBe("matched");
    const candidate = trace.steps[2]?.level?.candidates[0];
    expect(candidate).toMatchObject({ via: "uses" });
    expect(candidate?.clause).toMatchObject({
      file: "rules/lib/git.pl",
      origin: "lib",
    });
    const probe = nodes(trace).find((n) => n.goal.startsWith("clause("));
    expect(probe?.kind).toBe("builtin");
  });

  it("hashes the rule files into the version of a decision", async () => {
    const version = async () =>
      (await fx.gateResult("builder", bash("git status"))).detail?.rulesVersion;
    const before = await version();
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(await version()).toBe(before);
    fx.teamRules("rule(tool(_, bash(_, ls)), allow, default, allow_ls).\n");
    expect(await version()).not.toBe(before);
  });

  it("names the head variables as the source does", async () => {
    const rules = probeRules(
      "decide_rule(Agent, tool(_, bash(_, Cmd)), allow, 'probe/0') :- Cmd == 'probe names', Agent == builder.",
      "",
    );
    const { result, trace } = await fx.traced(
      "builder",
      bash("probe names"),
      {},
      { rulesDir: rules },
    );
    expect(result.rule).toBe("probe/0");
    const clause = nodes(trace).find(
      (n) =>
        n.kind === "clause" &&
        n.pred === "decide_rule/4" &&
        n.result === "matched",
    );
    expect(clause?.bindings).toEqual([
      { name: "Agent", value: "builder" },
      { name: "Cmd", value: "'probe names'" },
    ]);
  });
});
