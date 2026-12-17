// A team's own rules, teams/<id>/rules/*.pl, in module team:<id> (ADR 0147):
// they tighten the decisions of its members, named team:<id>:<name>, and a
// team whose rules do not load fails closed for its members only. How a team
// and an agent loosen, and what stops them, is in rule-strength.test.ts.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";

const fx = ruleFixture();

const edit: Action = {
  kind: "tool",
  tool: "Edit",
  input: { file_path: "a.ts" },
};
const task = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});

const FROZEN = "restrict(tool(_, edit(_, _)), deny, frozen).\n";

describe("team rules (ADR 0147)", () => {
  it("tighten a member's allowed action, named after the team", async () => {
    expect(await fx.decide("builder", edit)).toBe("allow edit_in_workspace/2");
    fx.teamRules(FROZEN);
    expect(await fx.decide("builder", edit)).toBe("deny team:t:frozen");
    expect(await fx.decide("lead", edit)).toBe("deny team:t:frozen");
  });

  it("leave an agent outside the team alone", async () => {
    fx.teamRules(FROZEN);
    expect(await fx.decide("other", edit)).toBe("allow edit_in_workspace/2");
  });

  it("lose to an agent's own deny on the same action, which is the stricter", async () => {
    fx.teamRules("restrict(tool(_, edit(_, _)), ask, review).\n");
    fx.agentRules("builder", "restrict(tool(_, edit(_, _)), deny, mine).\n");
    expect(await fx.decide("builder", edit)).toBe("deny builder:mine");
  });

  it("beat an agent's ask with a deny", async () => {
    fx.teamRules("restrict(tool(_, edit(_, _)), deny, theirs).\n");
    fx.agentRules("builder", "restrict(tool(_, edit(_, _)), ask, mine).\n");
    expect(await fx.decide("builder", edit)).toBe("deny team:t:theirs");
  });

  it("can declare a library rule that every member gets", async () => {
    expect(await fx.decide("builder", task("other"))).toBe(
      "allow accepts_tasks/2",
    );
    fx.teamRules("uses(no_delegation).\n");
    expect(await fx.decide("builder", task("other"))).toBe(
      "deny team:t:no_delegation",
    );
    expect(await fx.decide("lead", task("other"))).toBe(
      "deny team:t:no_delegation",
    );
    expect(await fx.decide("other", task("lead"))).toBe(
      "allow accepts_tasks/2",
    );
  });

  it("give a lead's delegate_team_or its members and the agents across teams", async () => {
    fx.agentRules("lead", "uses(delegate_team_or(flow, [])).\n");
    expect(await fx.decide("lead", task("builder"))).toBe(
      "allow team_routes/2",
    );
    expect(await fx.decide("lead", task("other"))).toBe("deny lead:flow");
    expect(await fx.decide("lead", task("lead"))).toBe("deny lead:flow");
    fx.agentRules("lead", "uses(delegate_team_or(flow, [other])).\n");
    expect(await fx.decide("lead", task("other"))).toBe(
      "allow accepts_tasks/2",
    );
    // A member that is not the lead has no team to delegate in.
    fx.agentRules("builder", "uses(delegate_team_or(flow, [])).\n");
    expect(await fx.decide("builder", task("lead"))).toBe("deny builder:flow");
  });

  describe("that do not load", () => {
    it("fail closed for the members and no one else, until fixed", async () => {
      fx.teamRules("restrict(tool(_, edit(_, _)), deny, frozen\n");
      expect(await fx.decide("builder", edit)).toBe("deny rules_error/0");
      expect(await fx.decide("lead", edit)).toBe("deny rules_error/0");
      expect(await fx.decide("other", edit)).toBe("allow edit_in_workspace/2");
      fx.teamRules(FROZEN);
      expect(await fx.decide("builder", edit)).toBe("deny team:t:frozen");
    });

    it("recover when the file is removed", async () => {
      fx.teamRules("not prolog (\n", "bad.pl");
      expect(await fx.decide("builder", edit)).toBe("deny rules_error/0");
      fx.removeTeamRules("bad.pl");
      expect(await fx.decide("builder", edit)).toBe(
        "allow edit_in_workspace/2",
      );
    });
  });

  it("answer a throw in one team rule as a deny named after the team", async () => {
    fx.teamRules("restrict(tool(_, edit(_, _)), allow, _) :- throw(boom).\n");
    expect(await fx.decide("builder", edit)).toBe("deny team:t:rules_error");
  });
});
