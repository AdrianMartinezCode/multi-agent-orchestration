// The real `teams/` folder next to `agents/`: every team loads, reads well and
// names agents that exist.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { loadTeams } from "../src/adapters/definitions/teams.ts";
import { readRules } from "../src/adapters/swipl/rules.ts";
import { engine } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");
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
      const dir = join(ROOT, "teams", t.id, "rules");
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
