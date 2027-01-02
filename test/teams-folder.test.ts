// The real `teams/` folder next to `agents/`: every team loads, reads well and
// names agents that exist.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { loadTeams } from "../src/adapters/out/definitions/teams.ts";
import { readRules } from "../src/adapters/out/swipl/rules.ts";
import { AGENTS, DEFINITIONS } from "./definitions.ts";
import { engine } from "./prolog.ts";

const { teams, errors } = loadTeams(AGENTS);
const load = (id: string) => new Agent({ dir: join(AGENTS, id) }).load();

describe("teams/", () => {
  it("loads without errors", () => {
    expect(errors).toEqual([]);
  });

  it("has the dev and ml teams", () => {
    expect(teams.map((t) => t.id)).toEqual(
      expect.arrayContaining(["dev", "ml"]),
    );
  });

  it("gives dev its lead and members, lead first", () => {
    const dev = teams.find((t) => t.id === "dev");
    expect(dev?.lead).toBe("lead");
    expect(dev?.members).toEqual([
      "lead",
      "scout",
      "architect",
      "builder",
      "reviewer",
      "debugger",
      "planner",
      "verifier",
    ]);
  });

  it("gives ml its lead and members, lead first", () => {
    const ml = teams.find((t) => t.id === "ml");
    expect(ml?.lead).toBe("ml-planner");
    expect(ml?.members).toEqual([
      "ml-planner",
      "data-generator",
      "data-curator",
      "ml-engineer",
      "model-evaluator",
    ]);
  });

  it("names in dev's charter when a change gets two reviews", () => {
    const dev = teams.find((t) => t.id === "dev");
    const charter = dev?.charter.replace(/\s+/g, " ");
    for (const words of [
      "two `reviewer` tasks",
      "neither mentioning the other",
      "secrets or permissions",
      "deleting or publishing data",
      "the gate's rules",
      "database schema",
      "concurrency in the queue or the dispatcher",
    ]) {
      expect(charter).toContain(words);
    }
  });

  it.each(["ops", "researcher"])("keeps %s out of every team", (id) => {
    const spec = load(id);
    expect(spec.team).toBeUndefined();
    expect(spec.teamRole).toBeUndefined();
  });

  describe.each(teams.map((t) => [t.id, t] as const))("%s", (_id, t) => {
    it("has a lowercase folder name usable as a Prolog atom", () => {
      expect(t.id).toMatch(/^[a-z][a-z0-9_-]*$/);
    });

    it("has a name", () => {
      expect(t.name.trim()).not.toBe("");
    });

    it("has a one-line description", () => {
      expect(t.description.trim()).toBeTruthy();
      expect(t.description).not.toContain("\n");
    });

    it("describes what it does and when to use it, briefly", () => {
      expect(t.description.length).toBeLessThanOrEqual(300);
      expect(t.description).toMatch(/\bUse (when|before|after|to)\b/);
    });

    it("has a charter", () => {
      expect(t.charter.trim()).not.toBe("");
    });

    it("loads its rules, if it has any (ADR 0147)", () => {
      const dir = join(DEFINITIONS, "teams", t.id, "rules");
      if (!existsSync(dir)) return;
      expect(() =>
        engine.consultTeam(t.id, readRules(dir, false)),
      ).not.toThrow();
    });

    it("has members that load as agents of this team, the lead as lead", () => {
      for (const m of t.members) {
        const spec = load(m);
        expect(spec.team, `member ${m}`).toBe(t.id);
        expect(spec.teamRole, `member ${m}`).toBe(
          m === t.lead ? "lead" : "member",
        );
      }
    });
  });
});

it("reports a bad workflow name in team.md", () => {
  const root = mkdtempSync(join(tmpdir(), "team-workflows-"));
  const dir = join(root, "teams", "dev");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "team.md"),
    "---\nname: Dev\ndescription: d\nlead: lead\nworkflows: [Bad_Name]\n---\n",
  );
  mkdirSync(join(root, "agents", "lead"), { recursive: true });
  writeFileSync(join(root, "agents", "lead", "agent.md"), "");
  const [bad] = loadTeams(join(root, "agents")).errors;
  rmSync(root, { recursive: true, force: true });
  expect(bad?.field).toBe("workflows");
});
