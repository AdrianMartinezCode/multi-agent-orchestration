import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentRepository } from "../../../src/adapters/out/definitions/fs-agent.repository.ts";
import { AgentListing } from "../../../src/core/agent/domain/model/agent-listing.ts";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import { ListAgentListingsUseCase } from "../../../src/core/agent/queries/list-agent-listings/list-agent-listings.use-case.ts";
import { CoreSkillUserReader } from "../../../src/features/skills/adapters/out/core/core-skill-user.reader.ts";
import type { SkillScope } from "../../../src/features/skills/domain/model/skill-scope.ts";
import { anAgentSpec } from "../fakes/an-agent-spec.ts";
import { tempDir, write } from "../fakes/definition-folders.ts";

const uses = (id: string, refs: string[], plugin?: string): AgentSpec =>
  anAgentSpec({
    id,
    ...(plugin ? { plugin } : {}),
    skills: refs.map((name) => ({ name, description: "" })),
  });

const skill = (id: string, name: string, scope: SkillScope = "global") => ({
  id,
  name,
  scope,
});

const listing = (id: string, loaded: { spec: AgentSpec } | { error: Error }) =>
  AgentListing.of({ id, dir: id, memoryRoot: id }, loaded);

const listed = (listings: AgentListing[]) => {
  const port = {
    calls: 0,
    execute() {
      this.calls++;
      return listings;
    },
  };
  return { port, users: new CoreSkillUserReader(port) };
};

const reader = (...specs: AgentSpec[]) =>
  listed(specs.map((spec) => listing(spec.id, { spec })));

const review = skill("s1", "review");
const acmeReview = skill("s2", "review", "plugin:acme");

describe("CoreSkillUserReader", () => {
  it("counts a core agent's own and shared refs for the global skill", () => {
    const { users } = reader(
      uses("zed", ["review"]),
      uses("amy", ["shared:review"]),
      uses("bob", ["other"]),
    );

    expect(users.usersOf(review)).toEqual(["amy", "zed"]);
  });

  it("counts a ref that pins a version", () => {
    const { users } = reader(
      uses("amy", ["review@2"]),
      uses("bob", ["shared:review@3"]),
    );

    expect(users.usersOf(review)).toEqual(["amy", "bob"]);
  });

  it("counts a plugin agent only through shared refs", () => {
    const { users } = reader(
      uses("own", ["review"], "acme"),
      uses("shared", ["shared:review"], "acme"),
    );

    expect(users.usersOf(review)).toEqual(["shared"]);
    expect(users.usersOf(acmeReview)).toEqual([]);
  });

  it("counts a plugin's skill only for that plugin's agents", () => {
    const { users } = reader(
      uses("inside", ["shared:acme.review"], "acme"),
      uses("outside", ["shared:acme.review"], "other"),
      uses("core", ["shared:acme.review"]),
    );

    expect(users.usersOf(acmeReview)).toEqual(["inside"]);
    expect(users.usersOf(review)).toEqual([]);
  });

  it("counts no plain ref for a project skill", () => {
    const { users } = reader(
      uses("amy", ["review", "shared:review"]),
      uses("bob", ["shared:review"], "acme"),
    );

    expect(users.usersOf(skill("s3", "review", "project:p1"))).toEqual([]);
  });

  it("lists each user once and allows an agent with no skills", () => {
    const { users } = reader(
      uses("amy", ["review", "shared:review", "review@2"]),
      anAgentSpec({ id: "none" }),
    );

    expect(users.usersOf(review)).toEqual(["amy"]);
  });

  it("leaves out an agent whose definition is broken", () => {
    const agentsDir = join(tempDir("skill-users"), "agents");
    for (const id of ["amy", "broken"]) {
      const own = join(agentsDir, id, "skills", "review", "SKILL.md");
      write(own, "---\nname: review\ndescription: Reviews.\n---\nReview.\n");
    }
    write(
      join(agentsDir, "amy", "agent.md"),
      "---\nname: amy\ndescription: Amy.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\nskills: [review]\n---\nYou work.\n",
    );
    write(
      join(agentsDir, "broken", "agent.md"),
      "---\nrunner: nope\nskills: [review]\n---\n",
    );
    const users = new CoreSkillUserReader(
      new ListAgentListingsUseCase(new FsAgentRepository(agentsDir)),
    );

    expect(users.usersOf(review)).toEqual(["amy"]);
    expect(users.unloadable()).toEqual(["broken"]);
  });

  it("names the agents that do not load, sorted", () => {
    const error = new Error("bad definition");
    const { users } = listed([
      listing("zed", { error }),
      listing("bob", { spec: uses("bob", []) }),
      listing("amy", { error }),
    ]);

    expect(users.unloadable()).toEqual(["amy", "zed"]);
  });

  it("names no agent when all load", () => {
    const { users } = reader(uses("amy", ["review"]));

    expect(users.unloadable()).toEqual([]);
  });

  it("answers for each skill given and reads the agents once", () => {
    const { users, port } = reader(
      uses("amy", ["review"]),
      uses("bob", ["shared:acme.review"], "acme"),
    );

    const found = users.usersOfEach([
      review,
      acmeReview,
      skill("s4", "unused"),
    ]);

    expect(Object.fromEntries(found)).toEqual({
      s1: ["amy"],
      s2: ["bob"],
      s4: [],
    });
    expect(port.calls).toBe(1);
  });
});
