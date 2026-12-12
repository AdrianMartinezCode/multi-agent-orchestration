// The team block in an agent's instructions (ADR 0096): the lead sees its team,
// charter and members; a member sees one line. Built from the folders every turn.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeSystemPrompt } from "../src/adapters/claude/args.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { teamFields } from "../src/adapters/definitions/teams.ts";
import { systemMessage } from "../src/core/app/context.ts";
import { teamContext } from "../src/core/app/team-context.ts";
import type { Team } from "../src/core/domain/team.ts";

const DEV: Team = {
  id: "dev",
  name: "Software development",
  description: "Builds software. Use to build.",
  lead: "lead",
  members: ["lead", "scout", "builder"],
  workflowNames: [],
  charter: "\nRoute by size.\nAsk the scout first.\n",
  dir: "/x/teams/dev",
};
const describeOf = (id: string): string | undefined =>
  ({ builder: "Writes the code." })[id as "builder"];

/** Writes `agents/<id>/agent.md` with the given frontmatter lines. */
function agent(root: string, id: string, front = "", body = `You are ${id}.`) {
  const dir = join(root, "agents", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    `---\nrunner: native\nmodel: fake\n${front}---\n${body}\n`,
  );
}

function writeDev(root: string, charter = "Route by size.") {
  mkdirSync(join(root, "teams", "dev"), { recursive: true });
  writeFileSync(
    join(root, "teams", "dev", "team.md"),
    `---\nname: Software development\ndescription: Builds software. Use to build.\nlead: lead\nmembers: [scout, builder]\n---\n${charter}\n`,
  );
}

/** A project with lead, scout, builder (in team dev) and ops (in none). */
function project(opts: { scoutFront?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "team-context-"));
  agent(root, "lead", "description: Plans the work. Use to start.\n");
  agent(root, "scout", opts.scoutFront ?? "description: Maps the code.\n");
  agent(root, "builder", "description: Writes the code.\n");
  agent(root, "ops");
  writeDev(root);
  return { root, agents: join(root, "agents") };
}

const load = (agents: string, id: string) =>
  new Agent({ dir: join(agents, id) }).load();

describe("teamContext", () => {
  it("shows the lead its team, charter and members, without itself", () => {
    const text = teamContext(DEV, "lead", describeOf);
    expect(text).toContain("## Your team: Software development (team:dev)");
    expect(text).toContain("Route by size.\nAsk the scout first.");
    expect(text).toContain("- `builder`: Writes the code.");
    expect(text).toMatch(/^- `scout`$/m);
    expect(text).not.toMatch(/^- `lead`/m);
    expect(text.indexOf("`scout`")).toBeLessThan(text.indexOf("`builder`"));
  });

  it("shows a member one line naming its team and lead, with no charter or roster", () => {
    const text = teamContext(DEV, "builder", describeOf);
    expect(text).toContain("## Your team");
    expect(text).toContain("team:dev");
    expect(text).toContain("`lead`");
    expect(text).not.toContain("Route by size.");
    expect(text).not.toContain("Members:");
    expect(text).not.toContain("Writes the code.");
  });
});

describe("teamFields", () => {
  it("returns the team, role and a block with each member's description", () => {
    const { agents } = project();
    const fields = teamFields(agents, "lead");
    expect(fields).toMatchObject({ team: "dev", teamRole: "lead" });
    expect(fields?.teamContext).toContain("Route by size.");
    expect(fields?.teamContext).toContain("- `scout`: Maps the code.");
    expect(fields?.teamContext).toContain("- `builder`: Writes the code.");
  });

  it("returns undefined for an agent in no team", () => {
    const { agents } = project();
    expect(teamFields(agents, "ops")).toBeUndefined();
  });

  it("lists a member whose agent.md is broken by id only, without throwing", () => {
    const { agents } = project({ scoutFront: "description: [oops\n" });
    let fields: ReturnType<typeof teamFields>;
    expect(() => {
      fields = teamFields(agents, "lead");
    }).not.toThrow();
    expect(fields?.teamContext).toMatch(/^- `scout`$/m);
    expect(fields?.teamContext).toContain("- `builder`: Writes the code.");
  });
});

describe("the team block in the system message", () => {
  it("comes after Runtime and before Memory, for every runner", () => {
    const { agents } = project();
    const spec = {
      ...load(agents, "lead"),
      featureContext: "## Memory\nA note.",
    };
    const text = systemMessage(spec);
    const runtime = text.indexOf("## Runtime");
    const team = text.indexOf("## Your team: Software development (team:dev)");
    const memory = text.indexOf("## Memory");
    expect(runtime).toBeGreaterThanOrEqual(0);
    expect(team).toBeGreaterThan(runtime);
    expect(memory).toBeGreaterThan(team);
    expect(claudeSystemPrompt(spec, "/wt")).toContain(
      "## Your team: Software development (team:dev)",
    );
  });

  it("is left out for an agent in no team", () => {
    const { agents } = project();
    const spec = load(agents, "ops");
    expect(systemMessage(spec)).not.toContain("## Your team");
    expect(claudeSystemPrompt(spec, "/wt")).not.toContain("## Your team");
  });

  it("is read again every turn: an edited charter shows at the next load", () => {
    const { root, agents } = project();
    const lead = new Agent({ dir: join(agents, "lead") });
    expect(systemMessage(lead.load())).toContain("Route by size.");
    writeDev(root, "Route by risk.");
    const text = systemMessage(lead.load());
    expect(text).toContain("Route by risk.");
    expect(text).not.toContain("Route by size.");
  });
});
