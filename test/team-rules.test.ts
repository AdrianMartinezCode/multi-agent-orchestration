// A team's own rules, teams/<id>/rules/*.pl, in module team:<id> (ADR 0147):
// they tighten the decisions of its members, named team:<id>:<name>, and a
// team whose rules do not load fails closed for its members only.
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import type { Action } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { engine, prolog } from "./prolog.ts";

let root: string;
let agentsDir: string;
let teamsDir: string;

const AGENT = (extra = "") =>
  `---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\ncan_message: [scout]\naccepts_tasks_from: ["*"]\n${extra}---\nWork.\n`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "team-rules-"));
  agentsDir = join(root, "agents");
  teamsDir = join(root, "teams");
  // lead and builder are in team t; other is in no team.
  for (const id of ["lead", "builder", "other"])
    write(agentsDir, id, "agent.md", AGENT());
  write(
    teamsDir,
    "t",
    "team.md",
    "---\nname: T\ndescription: A team. Use to test.\nlead: lead\nmembers: [builder]\n---\nCharter.\n",
  );
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  // The engine outlives the fixture: empty the files this test wrote.
  const empty = ["own.pl", "bad.pl"].map((name) => ({ name, text: "" }));
  engine.consultTeam("t", empty);
  engine.consultAgent("builder", empty);
  rmSync(root, { recursive: true, force: true });
});

function write(base: string, id: string, file: string, text: string) {
  const path = join(base, id, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

const teamRules = (text: string, file = "own.pl") =>
  write(teamsDir, "t", join("rules", file), text);
const agentRules = (agent: string, text: string, file = "own.pl") =>
  write(agentsDir, agent, join("rules", file), text);

const input = (agent: string, action: GateInput["action"]): GateInput => ({
  agent,
  action,
  spec: new Agent({ dir: join(agentsDir, agent) }).load(),
  workdir: join(root, "work"),
});

const decide = async (agent: string, action: Action) => {
  const { gate } = prolog(agentsDir, { teamsDir });
  const r = await gate(input(agent, action));
  return `${r.decision} ${r.rule}`;
};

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
    expect(await decide("builder", edit)).toBe("allow edit_in_workspace/2");
    teamRules(FROZEN);
    expect(await decide("builder", edit)).toBe("deny team:t:frozen");
    expect(await decide("lead", edit)).toBe("deny team:t:frozen");
  });

  it("leave an agent outside the team alone", async () => {
    teamRules(FROZEN);
    expect(await decide("other", edit)).toBe("allow edit_in_workspace/2");
  });

  it("lose to an agent's own deny on the same action, which is the stricter", async () => {
    teamRules("restrict(tool(_, edit(_, _)), ask, review).\n");
    agentRules("builder", "restrict(tool(_, edit(_, _)), deny, mine).\n");
    expect(await decide("builder", edit)).toBe("deny builder:mine");
  });

  it("beat an agent's ask with a deny", async () => {
    teamRules("restrict(tool(_, edit(_, _)), deny, theirs).\n");
    agentRules("builder", "restrict(tool(_, edit(_, _)), ask, mine).\n");
    expect(await decide("builder", edit)).toBe("deny team:t:theirs");
  });

  it("can declare a library rule that every member gets", async () => {
    expect(await decide("builder", task("other"))).toBe(
      "allow accepts_tasks/2",
    );
    teamRules("uses(no_delegation).\n");
    expect(await decide("builder", task("other"))).toBe(
      "deny team:t:no_delegation",
    );
    expect(await decide("lead", task("other"))).toBe(
      "deny team:t:no_delegation",
    );
    expect(await decide("other", task("lead"))).toBe("allow accepts_tasks/2");
  });

  describe("that do not load", () => {
    it("fail closed for the members and no one else, until fixed", async () => {
      teamRules("restrict(tool(_, edit(_, _)), deny, frozen\n");
      expect(await decide("builder", edit)).toBe("deny rules_error/0");
      expect(await decide("lead", edit)).toBe("deny rules_error/0");
      expect(await decide("other", edit)).toBe("allow edit_in_workspace/2");
      teamRules(FROZEN);
      expect(await decide("builder", edit)).toBe("deny team:t:frozen");
    });

    it("recover when the file is removed", async () => {
      teamRules("not prolog (\n", "bad.pl");
      expect(await decide("builder", edit)).toBe("deny rules_error/0");
      unlinkSync(join(teamsDir, "t", "rules", "bad.pl"));
      expect(await decide("builder", edit)).toBe("allow edit_in_workspace/2");
    });
  });

  it("answer a throw in one team rule as a deny named after the team", async () => {
    teamRules("restrict(tool(_, edit(_, _)), allow, _) :- throw(boom).\n");
    expect(await decide("builder", edit)).toBe("deny team:t:rules_error");
  });
});
