// Layered rules with strengths (ADR 0148): core, then the team, then the
// agent. restrict/3 and uses/1,2 only tighten; rule/4 may loosen, and the
// name then says what it loosened. A firm rule above may only be tightened
// from below, an invariant one not even that, and whatever fails denies.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";

const fx = ruleFixture();

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});
const read = (file_path: string): Action => ({
  kind: "tool",
  tool: "Read",
  input: { file_path },
});
/** An action no core rule knows: `default_deny/0` answers it. */
const UNKNOWN: Action = {
  kind: "tool",
  tool: "KillShell",
  input: { shell_id: "1" },
};
const X = "tool('KillShell', _)";
const createTask: Action = { kind: "create_task", agent: "other", input: "x" };
const thread = (over = {}) => ({ id: "t1", hops: 0, turns: 0, ...over });

const ALLOW_LS = "rule(tool(_, bash(_, ls)), allow, default, allow_ls).\n";

describe("loosening", () => {
  it("a team's rule/4 allows what core denies by default, and the name says so", async () => {
    expect(await fx.decide("builder", bash("ls"))).toBe("deny bash_allowed/2");
    fx.teamRules(ALLOW_LS);
    expect(await fx.decide("builder", bash("ls"))).toBe(
      "allow team:t:allow_ls[loosens:bash_allowed/2]",
    );
    expect(await fx.decide("other", bash("ls"))).toBe("deny bash_allowed/2");
  });

  it("restrict/3 cannot loosen: the core deny and its name stay", async () => {
    fx.agentRules("builder", `restrict(${X}, allow, n).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny default_deny/0");
  });

  it("at equal strength the more specific level wins", async () => {
    fx.teamRules(`rule(${X}, deny, default, td).\n`);
    fx.agentRules("builder", `rule(${X}, allow, default, aa).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe(
      "allow builder:aa[loosens:team:t:td]",
    );
  });

  it("inside one level, the strictest decision wins", async () => {
    fx.teamRules(
      `rule(${X}, allow, default, ta).\nrule(${X}, ask, default, tb).\n`,
    );
    expect(await fx.decide("builder", UNKNOWN)).toBe(
      "ask team:t:tb[loosens:default_deny/0]",
    );
  });

  it("inside one level, the higher strength wins before the decision", async () => {
    fx.teamRules(
      `rule(${X}, deny, default, d).\nrule(${X}, allow, firm, f).\n`,
    );
    expect(await fx.decide("builder", UNKNOWN)).toBe(
      "allow team:t:f[loosens:default_deny/0]",
    );
  });
});

describe("tightening", () => {
  it("a team's restrict/3 turns a core default allow into a deny", async () => {
    const file = "/home/u/work/a.ts";
    expect(await fx.decide("builder", read(file))).toBe(
      "allow read_only_tool/1",
    );
    fx.teamRules("restrict(tool('Read', _), deny, no_read).\n");
    expect(await fx.decide("builder", read(file))).toBe("deny team:t:no_read");
  });

  it("a firm rule above is tightened from below", async () => {
    fx.teamRules(`rule(${X}, allow, firm, f).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe(
      "allow team:t:f[loosens:default_deny/0]",
    );
    fx.agentRules("builder", `restrict(${X}, deny, mine).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny builder:mine");
  });
});

describe("a firm rule above is not loosened from below", () => {
  it("a team's firm library rule holds against an agent's rule/4", async () => {
    const commit = bash("git commit --no-verify");
    fx.teamRules("uses(no_verify_skip, firm).\n");
    expect(await fx.decide("builder", commit)).toBe(
      "deny team:t:no_verify_skip",
    );
    fx.agentRules(
      "builder",
      "rule(tool(_, bash(_, _)), allow, default, yolo).\n",
    );
    expect(await fx.decide("builder", commit)).toBe(
      "deny team:t:no_verify_skip",
    );
  });

  it("a firm library rule holds where core already denied, too", async () => {
    // No git prefix: core denies by bash_allowed/2 (default), so the team's
    // firm deny is not stricter, yet it still stops the agent's loosening.
    fx.agentFile(
      "builder",
      "---\nrunner: claude-cli\nworkspace: repo\nbash: [pnpm]\n---\nWork.\n",
    );
    const commit = bash("git commit --no-verify");
    fx.agentRules(
      "builder",
      "rule(tool(_, bash(_, _)), allow, default, yolo).\n",
    );
    expect(await fx.decide("builder", commit)).toBe(
      "allow builder:yolo[loosens:bash_allowed/2]",
    );
    fx.teamRules("uses(no_verify_skip, firm).\n");
    expect(await fx.decide("builder", commit)).toBe("deny bash_allowed/2");
  });

  it("a firm ask that is not stricter than core's deny still holds", async () => {
    // Core denies `cat` by default; the team's firm ask is looser than that
    // deny, yet it sets the Floor: the agent's rule/4 may not open it to an allow.
    const cat = bash("cat /x/ml-heldout/a.csv");
    fx.agentRules(
      "builder",
      "rule(tool(_, bash(_, _)), allow, default, yolo).\n",
    );
    expect(await fx.decide("builder", cat)).toBe(
      "allow builder:yolo[loosens:bash_allowed/2]",
    );
    fx.teamRules("uses(heldout_ask, firm).\n");
    expect(await fx.decide("builder", cat)).toBe("deny bash_allowed/2");
  });

  it("core firm rules hold against a team's rule/4", async () => {
    fx.teamRules("rule(tool(_, bash(_, _)), allow, default, any).\n");
    expect(await fx.decide("builder", bash("git status && ls"))).toBe(
      "deny bash_simple/1",
    );
  });
});

describe("an invariant core rule is never loosened", () => {
  it("a secret path stays denied under a firm team and an agent rule/4", async () => {
    fx.teamRules("rule(tool(_, read(_, _)), allow, firm, r).\n");
    fx.agentRules(
      "builder",
      "rule(tool(_, read(_, _)), allow, default, r2).\n",
    );
    expect(await fx.decide("builder", read("/x/a.token"))).toBe(
      "deny secret_path/1",
    );
  });

  it("the human's Claude memory notes stay denied under a firm team and an agent rule/4 (ADR 0149)", async () => {
    fx.teamRules("rule(tool(_, read(_, _)), allow, firm, r).\n");
    fx.agentRules(
      "builder",
      "rule(tool(_, read(_, _)), allow, default, r2).\n",
    );
    expect(
      await fx.decide(
        "builder",
        read("/home/u/.claude/projects/-home-u-repo/memory/a.md"),
      ),
    ).toBe("deny claude_memory_path/1");
  });

  it("an agent rule/4 cannot let an agent edit memory notes (ADR 0169)", async () => {
    fx.agentRules(
      "builder",
      "rule(tool('edit_memory', _), allow, default, e).\n",
    );
    const edit: Action = {
      kind: "tool",
      tool: "edit_memory",
      input: { agent: "other", note_id: "n_x", text: "x" },
    };
    expect(await fx.decide("builder", edit)).toBe(
      "deny human_manages_memory/1",
    );
  });

  it("the open-task limit stays under an agent rule/4", async () => {
    fx.agentRules("builder", "rule(create_task(_, _), allow, default, c).\n");
    const task = { depth: 0, chainAgents: [], openTasks: 4 };
    expect(await fx.decide("builder", createTask, { task })).toBe(
      "deny open_tasks/1",
    );
  });
});

describe("invariant in a team or agent file (ADR 0148)", () => {
  it("is allowed for a deny only: an invariant allow is a rules_error", async () => {
    fx.teamRules(`rule(${X}, allow, invariant, n).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny team:t:rules_error");
  });

  it("an invariant ask from a library rule is a rules_error too", async () => {
    fx.agentRules("builder", "uses(heldout_ask, invariant).\n");
    expect(await fx.decide("builder", read("/x/ml-heldout/a.csv"))).toBe(
      "deny builder:rules_error",
    );
  });

  it("so a team can never stop its members from tightening", async () => {
    fx.teamRules(`rule(${X}, allow, invariant, n).\n`);
    fx.agentRules("builder", `restrict(${X}, deny, mine).\n`);
    // The team's bad rule denies; it never locked the agent's level open.
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny team:t:rules_error");
    fx.teamRules(`rule(${X}, allow, firm, f).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny builder:mine");
  });

  it("an invariant deny locks the levels below", async () => {
    fx.teamRules(`rule(${X}, deny, invariant, no).\n`);
    fx.agentRules("builder", `rule(${X}, allow, default, a).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny team:t:no");
  });
});

describe("fails closed", () => {
  it("a broken agent file denies everything, whatever the team allows", async () => {
    fx.teamRules(`rule(${X}, allow, default, a).\n`);
    fx.agentRules("builder", "rule(( oops\n");
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny rules_error/0");
  });

  it("a team rule that throws denies, named after the team", async () => {
    fx.teamRules(`rule(${X}, allow, default, a) :- throw(boom).\n`);
    fx.agentRules("builder", `rule(${X}, allow, default, a).\n`);
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny team:t:rules_error");
  });

  it.each([
    ["team", "teamRules", "team:t:rules_error"],
    ["agent", "agentRules", "builder:rules_error"],
  ] as const)(
    "an unknown strength in the %s's rule/4 denies",
    async (_, how, name) => {
      const text = `rule(${X}, allow, bogus, n).\n`;
      if (how === "teamRules") fx.teamRules(text);
      else fx.agentRules("builder", text);
      expect(await fx.decide("builder", UNKNOWN)).toBe(`deny ${name}`);
    },
  );

  it("an unknown library rule denies", async () => {
    fx.teamRules("uses(nope).\n");
    expect(await fx.decide("builder", UNKNOWN)).toBe("deny team:t:rules_error");
  });
});

describe("taint and grant come after the resolution", () => {
  const tainted = { thread: thread({ tainted: true }) };

  it("a tainted thread asks before a loosened risky action", async () => {
    fx.teamRules(ALLOW_LS);
    expect(await fx.decide("builder", bash("ls"), tainted)).toBe(
      "ask tainted_thread/1",
    );
  });

  it("a grant allows that ask", async () => {
    fx.teamRules(ALLOW_LS);
    fx.grant();
    expect(await fx.decide("builder", bash("ls"), tainted)).toBe(
      "allow approved/0",
    );
  });

  it("a grant does not open an invariant deny a team tried to loosen", async () => {
    fx.teamRules("rule(tool(_, read(_, _)), allow, default, r).\n");
    fx.grant();
    expect(await fx.decide("builder", read("/x/a.token"), tainted)).toBe(
      "deny secret_path/1",
    );
  });

  it("a grant does not open a memory path either (ADR 0149)", async () => {
    fx.teamRules("rule(tool(_, read(_, _)), allow, default, r).\n");
    fx.grant();
    expect(
      await fx.decide(
        "builder",
        read("/home/u/.claude/projects/-home-u-repo/memory/a.md"),
        tainted,
      ),
    ).toBe("deny claude_memory_path/1");
  });
});
