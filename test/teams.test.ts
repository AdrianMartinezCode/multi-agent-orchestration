// Teams: a folder `teams/<id>/team.md` next to `agents/` names a lead, its
// members and a charter. A broken team is left out with an error, never a throw.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { loadTeams, teamFields } from "../src/adapters/definitions/teams.ts";
import { agentFacts } from "../src/adapters/swipl/facts.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import { teamRoles, teamsDirFor } from "../src/core/domain/team.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { prolog } from "./prolog.ts";

const AGENT_MD = "---\nrunner: native\nmodel: fake\n---\nYou are an agent.\n";

/** A project root with agents a, b, c, d and no teams. */
function project(): { root: string; agents: string } {
  const root = mkdtempSync(join(tmpdir(), "teams-"));
  const agents = join(root, "agents");
  for (const id of ["a", "b", "c", "d"]) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(join(agents, id, "agent.md"), AGENT_MD);
  }
  return { root, agents };
}

/** Writes `teams/<id>/team.md` with the given raw text. */
function rawTeam(root: string, id: string, text: string): void {
  mkdirSync(join(root, "teams", id), { recursive: true });
  writeFileSync(join(root, "teams", id, "team.md"), text);
}

/** Writes a well-formed team. */
function team(
  root: string,
  id: string,
  lead: string,
  members: string[],
  charter = `Charter of ${id}.`,
): void {
  rawTeam(
    root,
    id,
    `---\nname: Team ${id}\ndescription: Team ${id} does things. Use when needed.\nlead: ${lead}\nmembers: [${members.join(", ")}]\n---\n${charter}\n`,
  );
}

const without = (e: AgentConfigError) => e.message.replace(e.file, "");

describe("teamsDirFor", () => {
  it("is the teams/ folder next to the agents folder", () => {
    expect(teamsDirFor("/x/proj/agents")).toBe("/x/proj/teams");
  });
});

describe("loadTeams", () => {
  it("loads a team from its team.md", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"], "We build things together.");
    const { teams, errors } = loadTeams(agents);
    expect(errors).toEqual([]);
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({
      id: "t1",
      name: "Team t1",
      description: "Team t1 does things. Use when needed.",
      lead: "a",
      members: ["a", "b"],
      charter: "We build things together.",
    });
  });

  it("lists the lead once, first, when it is also in members", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b", "a"]);
    const { teams, errors } = loadTeams(agents);
    expect(errors).toEqual([]);
    expect(teams[0]?.members).toEqual(["a", "b"]);
  });

  it("returns teams in sorted folder order", () => {
    const { root, agents } = project();
    team(root, "t2", "c", ["d"]);
    team(root, "t1", "a", ["b"]);
    expect(loadTeams(agents).teams.map((t) => t.id)).toEqual(["t1", "t2"]);
  });

  it("reads the teams folder given as the second argument", () => {
    const { root, agents } = project();
    const other = join(root, "elsewhere");
    mkdirSync(join(other, "x"), { recursive: true });
    writeFileSync(
      join(other, "x", "team.md"),
      "---\nname: X\ndescription: X team. Use to test.\nlead: a\nmembers: [b]\n---\nCharter.\n",
    );
    expect(loadTeams(agents, other).teams.map((t) => t.id)).toEqual(["x"]);
  });

  it("returns no teams and no errors without a teams/ folder", () => {
    const { agents } = project();
    expect(loadTeams(agents)).toEqual({ teams: [], errors: [] });
  });

  it("skips a folder without a team.md", () => {
    const { root, agents } = project();
    mkdirSync(join(root, "teams", "x"), { recursive: true });
    expect(loadTeams(agents)).toEqual({ teams: [], errors: [] });
  });

  const BAD = "---\nname: Bad\ndescription: Bad team.\n";
  const withLeadMembers = (lead = "a", members = "[b]") =>
    `${BAD}lead: ${lead}\nmembers: ${members}\n---\nCharter.\n`;

  const cases: [string, string, string | null, string?][] = [
    ["no frontmatter", "Just a charter.\n", null],
    ["invalid YAML", "---\nname: [unclosed\nlead: a\n---\nCharter.\n", null],
    ["non-mapping frontmatter", "---\n- a\n- b\n---\nCharter.\n", null],
    [
      "unknown key",
      `${BAD}lead: a\nmembers: [b]\nmember: [c]\n---\nCharter.\n`,
      "member",
    ],
    [
      "missing name",
      "---\ndescription: D.\nlead: a\nmembers: [b]\n---\nCharter.\n",
      "name",
    ],
    [
      "empty name",
      "---\nname: ''\ndescription: D.\nlead: a\nmembers: [b]\n---\nCharter.\n",
      "name",
    ],
    [
      "missing description",
      "---\nname: Bad\nlead: a\nmembers: [b]\n---\nCharter.\n",
      "description",
    ],
    [
      "newline in description",
      '---\nname: Bad\ndescription: "line one\\nline two"\nlead: a\nmembers: [b]\n---\nCharter.\n',
      "description",
    ],
    ["missing lead", `${BAD}members: [b]\n---\nCharter.\n`, "lead"],
    ["non-string lead", withLeadMembers("[a]"), "lead"],
    ["members not a list", withLeadMembers("a", "b"), "members"],
    ["members not strings", withLeadMembers("a", "[1, 2]"), "members"],
    ["unknown lead", withLeadMembers("ghost"), "lead"],
    ["unknown member", withLeadMembers("a", "[ghost]"), "members"],
    ["member listed twice", withLeadMembers("a", "[b, b]"), "members"],
  ];

  it.each(cases)("leaves out a team with %s", (_name, text, field) => {
    const { root, agents } = project();
    team(root, "t-ok", "c", ["d"]);
    rawTeam(root, "t-bad", text);
    const { teams, errors } = loadTeams(agents);
    expect(teams.map((t) => t.id)).toEqual(["t-ok"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(AgentConfigError);
    expect(errors[0]?.file.endsWith(join("t-bad", "team.md"))).toBe(true);
    expect(errors[0]?.field).toBe(field);
  });

  it("leaves out a team whose folder name is not plain", () => {
    const { root, agents } = project();
    team(root, "t-ok", "c", ["d"]);
    team(root, "Bad Team", "a", ["b"]);
    const { teams, errors } = loadTeams(agents);
    expect(teams.map((t) => t.id)).toEqual(["t-ok"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file.endsWith(join("Bad Team", "team.md"))).toBe(true);
    expect(errors[0]?.field).toBeNull();
  });

  it("puts an agent in one team only: the later team gets the error", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    team(root, "t2", "c", ["b"]);
    const { teams, errors } = loadTeams(agents);
    expect(teams.map((t) => t.id)).toEqual(["t1"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file.endsWith(join("t2", "team.md"))).toBe(true);
    expect(errors[0]?.field).toBe("members");
    expect(without(errors[0] as AgentConfigError)).toMatch(/\bb\b/);
    expect(without(errors[0] as AgentConfigError)).toMatch(/\bt1\b/);
    expect(teamRoles(teams).get("b")).toEqual({ team: "t1", role: "member" });
  });

  it("rejects a lead that already belongs to an earlier team", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    team(root, "t2", "b", ["c"]);
    const { teams, errors } = loadTeams(agents);
    expect(teams.map((t) => t.id)).toEqual(["t1"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file.endsWith(join("t2", "team.md"))).toBe(true);
    expect(errors[0]?.field).toBe("lead");
  });

  it("returns one error, not a throw, when teams is a plain file", () => {
    const { root, agents } = project();
    writeFileSync(join(root, "teams"), "not a folder\n");
    const { teams, errors } = loadTeams(agents);
    expect(teams).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(AgentConfigError);
    expect(errors[0]?.file).toBe(join(root, "teams"));
  });

  it("counts an agent with a broken agent.md as a member", () => {
    const { root, agents } = project();
    writeFileSync(join(agents, "b", "agent.md"), "no frontmatter here\n");
    team(root, "t1", "a", ["b"]);
    const { teams, errors } = loadTeams(agents);
    expect(errors).toEqual([]);
    expect(teams[0]?.members).toEqual(["a", "b"]);
  });
});

describe("teamRoles and teamFields", () => {
  it("maps each member to its team and role", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    const roles = teamRoles(loadTeams(agents).teams);
    expect(roles.get("a")).toEqual({ team: "t1", role: "lead" });
    expect(roles.get("b")).toEqual({ team: "t1", role: "member" });
    expect(roles.has("d")).toBe(false);
  });

  it("finds the team and role of one agent, or nothing", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    expect(teamFields(agents, "b")).toMatchObject({
      team: "t1",
      teamRole: "member",
    });
    expect(teamFields(agents, "d")).toBeUndefined();
  });
});

describe("Agent.load() with teams", () => {
  it("sets team and teamRole from the team files", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    const a = new Agent({ dir: join(agents, "a") }).load();
    expect(a.team).toBe("t1");
    expect(a.teamRole).toBe("lead");
    const b = new Agent({ dir: join(agents, "b") }).load();
    expect(b.team).toBe("t1");
    expect(b.teamRole).toBe("member");
  });

  it("leaves team and teamRole unset for an agent in no team", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    const d = new Agent({ dir: join(agents, "d") }).load();
    expect(d.team).toBeUndefined();
    expect(d.teamRole).toBeUndefined();
  });

  it("still loads an agent when teams is a plain file, without a team", () => {
    const { root, agents } = project();
    writeFileSync(join(root, "teams"), "not a folder\n");
    const a = new Agent({ dir: join(agents, "a") }).load();
    expect(a.id).toBe("a");
    expect(a.team).toBeUndefined();
    expect(a.teamRole).toBeUndefined();
  });

  it("still loads an agent when its team.md is broken, without a team", () => {
    const { root, agents } = project();
    rawTeam(root, "t1", "not a team file\n");
    const a = new Agent({ dir: join(agents, "a") }).load();
    expect(a.id).toBe("a");
    expect(a.team).toBeUndefined();
    expect(a.teamRole).toBeUndefined();
  });
});

describe("team facts", () => {
  it("adds team/1 once per team, team_member/2 and team_lead/2", () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    const specs: AgentSpec[] = ["a", "b", "d"].map((id) =>
      new Agent({ dir: join(agents, id) }).load(),
    );
    const facts = agentFacts(specs).filter((f) => f.name.startsWith("team"));
    const keys = facts.map((f) => `${f.name}(${f.args.join(",")})`);
    expect(keys.filter((k) => k === "team(t1)")).toHaveLength(1);
    expect([...keys].sort()).toEqual(
      [
        "team(t1)",
        "team_lead(t1,a)",
        "team_member(t1,a)",
        "team_member(t1,b)",
      ].sort(),
    );
    expect(keys.some((k) => k.endsWith(",d)"))).toBe(false);
  });
});

describe("gate with team facts", () => {
  it("loads gate.pl with the team predicates declared (rules_error otherwise)", async () => {
    const { root, agents } = project();
    team(root, "t1", "a", ["b"]);
    const { gate } = prolog(agents);
    const spec = new Agent({ dir: join(agents, "a") }).load();
    const result = await gate({ agent: "a", action: { kind: "turn" }, spec });
    expect(spec.team).toBe("t1");
    expect(result.rule).not.toBe("rules_error/0");
  });
});
