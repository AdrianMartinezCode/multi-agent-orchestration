// Addressing a team (ADR 0096): `team:<id>` resolves to the team's lead before
// any check that looks at the target; plain ids pass through untouched.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { teamSource } from "../src/adapters/definitions/teams.ts";
import {
  resolveAction,
  resolveTarget,
  TEAM_PREFIX,
} from "../src/core/domain/address.ts";
import type { Action } from "../src/core/domain/types.ts";

const AGENT_MD = "---\nrunner: native\nmodel: fake\n---\nYou are an agent.\n";

/** A project root with agents a, b, c, a good team `dev` (lead a) and a broken team `bad`. */
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "address-"));
  const agents = join(root, "agents");
  for (const id of ["a", "b", "c"]) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(join(agents, id, "agent.md"), AGENT_MD);
  }
  const team = (id: string, lead: string, members: string) => {
    mkdirSync(join(root, "teams", id), { recursive: true });
    writeFileSync(
      join(root, "teams", id, "team.md"),
      `---\nname: Team ${id}\ndescription: Team ${id} does things. Use when needed.\nlead: ${lead}\nmembers: ${members}\n---\nCharter.\n`,
    );
  };
  team("dev", "a", "[b]");
  team("bad", "ghost", "[c]");
  return agents;
}

describe("TEAM_PREFIX", () => {
  it("is team:", () => {
    expect(TEAM_PREFIX).toBe("team:");
  });
});

describe("resolveTarget", () => {
  it("resolves team:<id> to the team's lead and keeps the team", () => {
    expect(resolveTarget(teamSource(project()), "team:dev")).toEqual({
      agent: "a",
      team: "dev",
    });
  });

  it("returns a plain id as it is, even when it is not an agent", () => {
    const agents = project();
    expect(resolveTarget(teamSource(agents), "b")).toEqual({ agent: "b" });
    expect(resolveTarget(teamSource(agents), "ghost")).toEqual({
      agent: "ghost",
    });
  });

  it("errors on an unknown team and on an empty team id", () => {
    const agents = project();
    expect(resolveTarget(teamSource(agents), "team:nope")).toEqual({
      error: "unknown team 'nope'",
    });
    expect(resolveTarget(teamSource(agents), "team:")).toEqual({
      error: "unknown team ''",
    });
  });

  it("shows why a broken team cannot be addressed", () => {
    const result = resolveTarget(teamSource(project()), "team:bad");
    expect(result).toHaveProperty("error");
    const { error } = result as { error: string };
    expect(error.startsWith("unknown team 'bad' (")).toBe(true);
    expect(error).toContain("is not an agent");
  });
});

describe("resolveAction", () => {
  it("rewrites send_message.to to the lead and keeps the team", () => {
    const action: Action = { kind: "send_message", to: "team:dev", body: "hi" };
    expect(resolveAction(teamSource(project()), action)).toEqual({
      action: { kind: "send_message", to: "a", body: "hi" },
      team: "dev",
    });
  });

  it("rewrites create_task.agent to the lead and keeps the team", () => {
    const action: Action = {
      kind: "create_task",
      agent: "team:dev",
      input: "do it",
    };
    expect(resolveAction(teamSource(project()), action)).toEqual({
      action: { kind: "create_task", agent: "a", input: "do it" },
      team: "dev",
    });
  });

  it("passes other actions through with no team", () => {
    const action: Action = { kind: "turn" };
    const result = resolveAction(teamSource(project()), action);
    expect(result).toEqual({ action });
    expect(result).not.toHaveProperty("team");
  });

  it("passes a plain target through with no team", () => {
    const action: Action = { kind: "send_message", to: "b", body: "hi" };
    const result = resolveAction(teamSource(project()), action);
    expect(result).toEqual({ action });
    expect(result).not.toHaveProperty("team");
  });

  it("errors on an unknown team", () => {
    expect(
      resolveAction(teamSource(project()), {
        kind: "create_task",
        agent: "team:nope",
        input: "x",
      }),
    ).toEqual({ error: "unknown team 'nope'" });
    expect(
      resolveAction(teamSource(project()), {
        kind: "send_message",
        to: "team:nope",
        body: "x",
      }),
    ).toEqual({ error: "unknown team 'nope'" });
  });
});
