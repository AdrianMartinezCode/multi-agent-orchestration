import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/adapters/cli/main.ts";

let root: string;

function writeAgent(id: string): void {
  mkdirSync(join(root, "agents", id), { recursive: true });
  writeFileSync(
    join(root, "agents", id, "agent.md"),
    `---\nmodel: default\ncan_message: []\n---\nYou are ${id}.\n`,
  );
}

function writeTeam(id: string, lead: string, members: string[]): void {
  mkdirSync(join(root, "teams", id), { recursive: true });
  writeFileSync(
    join(root, "teams", id, "team.md"),
    `---\nname: ${id === "t1" ? "Team one" : "Bad team"}\ndescription: Does one thing\nlead: ${lead}\nmembers: [${members.join(", ")}]\n---\nCharter.\n`,
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "teams-cli-"));
  for (const id of ["a", "b", "c", "solo"]) writeAgent(id);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [
      ...args,
      "--db",
      join(root, "data", "agents.db"),
      "--agents",
      join(root, "agents"),
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err };
}

describe("cli teams", () => {
  it("lists teams, broken team files and agents in no team", async () => {
    writeTeam("t1", "a", ["b"]);
    writeTeam("bad", "ghost", []);
    const { code, out } = await cli("teams");
    expect(code).toBe(0);
    const lines = out.join("\n").split("\n");
    const at = (needle: string) => lines.findIndex((l) => l.includes(needle));
    expect(lines[0]).toBe("t1  Team one  (lead: a)");
    expect(lines[1]).toBe("  Does one thing");
    expect(lines[2]).toBe("  members: a, b");
    expect(lines[3]).toBe("broken:");
    expect(lines[4]).toContain("bad/team.md");
    expect(lines[4]).toContain('"ghost" is not an agent');
    expect(at("bad/team.md")).toBeGreaterThan(at("broken:"));
    expect(lines.at(-1)).toBe("no team: c, solo");
  });

  it("--json prints teams, errors and noTeam in one line of output", async () => {
    writeTeam("t1", "a", ["b"]);
    writeTeam("bad", "ghost", []);
    const { code, out } = await cli("teams", "--json");
    expect(code).toBe(0);
    expect(out).toHaveLength(1);
    const parsed = JSON.parse(out[0] ?? "") as {
      teams: unknown[];
      errors: { file: string; message: string }[];
      noTeam: string[];
    };
    expect(parsed.teams).toEqual([
      {
        id: "t1",
        name: "Team one",
        description: "Does one thing",
        lead: "a",
        members: ["a", "b"],
      },
    ]);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]?.file.endsWith("bad/team.md")).toBe(true);
    expect(parsed.errors[0]?.message).toContain("ghost");
    expect(parsed.noTeam).toEqual(["c", "solo"]);
  });

  it("without a teams folder prints none and every agent", async () => {
    const { code, out } = await cli("teams");
    expect(code).toBe(0);
    expect(out).toEqual(["teams: none", "no team: a, b, c, solo"]);
  });
});
