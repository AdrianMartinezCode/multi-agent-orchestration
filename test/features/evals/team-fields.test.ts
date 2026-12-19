// The team frontmatter slot (ADR 0128) and the eval_profile key of evals.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTeams } from "../../../src/adapters/definitions/teams.ts";
import { parseTeam } from "../../../src/core/domain/team.ts";
import { defineFeature } from "../../../src/features/adapter-types.ts";
import {
  EVAL_PROFILE,
  EVAL_PROFILE_TEAM,
} from "../../../src/features/evals/app/field.ts";
import {
  buildRegistry,
  RegistryError,
  registry,
} from "../../../src/features/registry.ts";

const AGENT_MD = "---\nrunner: native\nmodel: fake\n---\nYou are an agent.\n";

/** A project with agents a and b, and teams/t/team.md with `extra` frontmatter lines. */
function project(extra: string): { root: string; agents: string } {
  const root = mkdtempSync(join(tmpdir(), "team-fields-"));
  const agents = join(root, "agents");
  for (const id of ["a", "b"]) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(join(agents, id, "agent.md"), AGENT_MD);
  }
  mkdirSync(join(root, "teams", "t"), { recursive: true });
  writeFileSync(
    join(root, "teams", "t", "team.md"),
    `---\nname: T\ndescription: Does things.\nlead: a\nmembers: [b]\n${extra}---\nCharter.\n`,
  );
  return { root, agents };
}

const NAMES = { resolve: (n: string) => n, has: () => true };

describe("team frontmatter keys of a feature", () => {
  it("evals claims eval_profile for agents and teams", () => {
    expect(EVAL_PROFILE).toMatchObject({
      key: "eval_profile",
      type: "string",
      specKey: "evalProfile",
    });
    expect(EVAL_PROFILE_TEAM).toMatchObject({
      key: "eval_profile",
      type: "string",
      specKey: "evalProfile",
    });
    expect(registry.teamFields.get("eval_profile")?.feature).toBe("evals");
    expect(registry.fields.get("eval_profile")?.feature).toBe("evals");
  });

  it("stores the value in Team.fields by spec key", () => {
    const { agents } = project("eval_profile: team\n");
    const { teams, errors } = loadTeams(agents);
    expect(errors).toEqual([]);
    expect(teams[0]?.fields).toEqual({ evalProfile: "team" });
  });

  it("leaves Team.fields unset when no feature key is written", () => {
    const { agents } = project("");
    const { teams } = loadTeams(agents);
    expect(teams[0]?.fields).toBeUndefined();
  });

  it("rejects the key as unknown when no feature declares it", () => {
    const read = () => ({
      data: {
        name: "T",
        description: "d",
        lead: "a",
        members: [],
        eval_profile: "team",
      },
      body: "",
    });
    expect(() => parseTeam("/x/teams/t", read, NAMES, new Map())).toThrow(
      /unknown key/,
    );
    const team = parseTeam("/x/teams/t", read, NAMES, new Map(), undefined, [
      EVAL_PROFILE_TEAM,
    ]);
    expect(team.fields).toEqual({ evalProfile: "team" });
  });

  it("names the file and the field when the value has the wrong type", () => {
    const { agents } = project("eval_profile: 3\n");
    const { teams, errors } = loadTeams(agents);
    expect(teams).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.field).toBe("eval_profile");
    expect(errors[0]?.file).toMatch(/team\.md$/);
    expect(errors[0]?.message).toMatch(/must be a non-empty string/);
  });

  it("throws when two features claim the same team key", () => {
    const spec = { key: "x_key", type: "string", specKey: "xKey" } as const;
    const build = () =>
      buildRegistry([
        defineFeature({ id: "a", teamFrontmatter: [spec] }),
        defineFeature({ id: "b", teamFrontmatter: [spec] }),
      ]);
    expect(build).toThrow(RegistryError);
    expect(build).toThrow(/x_key/);
  });
});
