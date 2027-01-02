// The audio fixture plugin as committed (ADR 0154, step E1b): its exact layout,
// and the ids it loads as. The other plugin tests copy it and change a file;
// this one reads the folder itself, so a change to the fixture shows here.

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { FsPluginShapeReader } from "../src/features/workflows/adapters/out/fs/fs-plugin-shape.reader.ts";
import { AGENTS } from "./definitions.ts";
import { fsProject } from "./support/agents.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const DEFS = join(FIXTURE, ".agentbus");
const ROOT: PluginRoot = {
  definitionsDir: DEFS,
  repoDir: FIXTURE,
  serverRoot: repo,
};

/** Core's real agents, teams and workflows, with the fixture beside them. */
const defs = fsProject(AGENTS, [ROOT]);

const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort();

const folders = (dir: string) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

describe("the audio fixture plugin's layout", () => {
  it("has exactly agents mixer and reviewer, team dev, workflow change and skill eq", () => {
    expect(folders(DEFS)).toEqual(["agents", "shared", "teams", "workflows"]);
    expect(folders(join(DEFS, "agents"))).toEqual(["mixer", "reviewer"]);
    expect(folders(join(DEFS, "teams"))).toEqual(["dev"]);
    expect(folders(join(DEFS, "workflows"))).toEqual(["change"]);
    expect(folders(join(DEFS, "shared"))).toEqual(["skills"]);
    expect(folders(join(DEFS, "shared", "skills"))).toEqual(["eq"]);
  });

  it("holds no other file, no .pl and no code", () => {
    expect(files(DEFS)).toEqual([
      "agents/mixer/SOUL.md",
      "agents/mixer/agent.md",
      "agents/reviewer/SOUL.md",
      "agents/reviewer/agent.md",
      "plugin.md",
      "shared/skills/eq/SKILL.md",
      "teams/dev/team.md",
      "workflows/change/WORKFLOW.md",
      "workflows/change/review.md",
    ]);
  });
});

describe("the audio fixture plugin's ids", () => {
  it("loads its agents as audio.mixer and audio.reviewer", () => {
    expect(
      defs.agents
        .all()
        .map((s) => s.id)
        .filter((id) => id.startsWith("audio."))
        .sort(),
    ).toEqual(["audio.mixer", "audio.reviewer"]);
    expect(defs.agents.find("audio.mixer")?.plugin).toBe("audio");
    expect(defs.agents.find("audio.reviewer")?.plugin).toBe("audio");
  });

  it("loads its team as team audio.dev with lead audio.mixer", () => {
    const { teams, errors } = defs.teams.all();
    expect(errors).toEqual([]);
    const audio = teams.filter((t) => t.id.startsWith("audio."));
    expect(audio.map((t) => t.id)).toEqual(["audio.dev"]);
    expect(audio[0]?.lead).toBe("audio.mixer");
    expect(audio[0]?.members).toEqual(["audio.mixer", "audio.reviewer"]);
    expect(defs.agents.find("audio.mixer")?.team).toBe("audio.dev");
  });

  it("reads its workflow folder change as the shape audio.change, which its team names", () => {
    const [read] = new FsPluginShapeReader([ROOT], AGENTS).all();
    expect(read?.files).toMatchObject([
      { ref: "audio.change", draft: { name: "audio.change" } },
    ]);
    const team = defs.teams.all().teams.find((t) => t.id === "audio.dev");
    expect(team?.workflowNames).toEqual(["change"]);
  });

  it("loads its shared skill folder eq as audio.eq, listed as shared:audio.eq", () => {
    expect(defs.agents.find("audio.mixer")?.skills).toEqual([
      expect.objectContaining({
        name: "shared:audio.eq",
        shared: true,
        sharedDir: join(DEFS, "shared"),
      }),
    ]);
  });

  it("has one plugin, audio, and no load error", () => {
    const { plugins, errors } = defs.plugins.all();
    expect(errors).toEqual([]);
    expect(plugins.map((p) => p.manifest.id)).toEqual(["audio"]);
  });
});
