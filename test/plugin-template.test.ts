// The starting template (`templates/plugin/`, ADR 0154 decision 12) is itself a
// valid plugin: loading it says nothing is wrong, its `rules:` example is an
// entry the rule catalogue allows, and `scaffold` with its own id gives its
// files back unchanged.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAllSpecs } from "../src/adapters/out/definitions/agents.ts";
import { readPluginManifest } from "../src/adapters/out/definitions/plugin-manifest.ts";
import { FsPluginSourceReader } from "../src/features/plugins/adapters/out/fs/fs-plugin-source.reader.ts";
import {
  scaffoldFiles,
  TEMPLATE_PLUGIN,
} from "../src/features/plugins/domain/model/scaffold.ts";
import { AGENTS, DEFINITIONS, RULES } from "./definitions.ts";
import { tempHome } from "./plugins-repo.ts";

const repo = join(import.meta.dirname, "..");
const TEMPLATE_REPO = join(DEFINITIONS, "templates", "plugin");
const DEFS = join(TEMPLATE_REPO, ".agentbus");

type Entry = {
  params: { name: string }[];
  strengths: string[];
};
const catalogue: Record<string, Entry> = JSON.parse(
  readFileSync(join(RULES, "lib", "catalogue.json"), "utf8"),
);

describe("the plugin template", () => {
  it("validates as a plugin with no error and no warning", () => {
    const { home, drop } = tempHome();
    try {
      const found = new FsPluginSourceReader({ home }).inspect(
        TEMPLATE_REPO,
        repo,
        "",
      );
      expect(found.errors).toEqual([]);
      expect(found.manifest?.id).toBe(TEMPLATE_PLUGIN);
      expect(found.agents).toEqual([`${TEMPLATE_PLUGIN}.assistant`]);
    } finally {
      drop();
    }
  });

  it("carries a rules: example that the catalogue allows", () => {
    const { rules } = readPluginManifest(DEFS);
    expect(rules).not.toEqual([]);
    for (const entry of rules) {
      const [name, ...rest] = Object.keys(entry as object);
      expect(rest).toEqual([]);
      const rule = catalogue[name as string];
      expect(rule, `${name} is in the catalogue`).toBeDefined();
      const given = (entry as Record<string, Record<string, unknown>>)[
        name as string
      ];
      const { strength, ...params } = given ?? {};
      expect(rule?.strengths).toContain(strength ?? "default");
      for (const p of Object.keys(params)) {
        expect(rule?.params.map((q) => q.name)).toContain(p);
      }
    }
  });

  it("is what scaffold gives for its own id and its one agent", () => {
    const { home, drop } = tempHome();
    try {
      const template = new FsPluginSourceReader({ home }).template();
      expect(template.map((f) => f.path).sort()).toEqual([
        "agents/assistant/SOUL.md",
        "agents/assistant/agent.md",
        "plugin.md",
        "teams/dev/team.md",
        "workflows/small-change.json",
      ]);
      expect(
        scaffoldFiles(template, { id: TEMPLATE_PLUGIN, agents: [] }),
      ).toEqual([...template].sort((a, b) => a.path.localeCompare(b.path)));
    } finally {
      drop();
    }
  });

  // E6: an agent scaffolded from the template could neither take a task nor commit.
  it("gives an agent that takes tasks from anyone and commits its change", () => {
    const spec = loadAllSpecs(AGENTS, [
      { definitionsDir: DEFS, repoDir: TEMPLATE_REPO, serverRoot: repo },
    ]).find((s) => s.id === `${TEMPLATE_PLUGIN}.assistant`);
    expect(spec?.acceptsTasksFrom).toEqual(["*"]);
    expect(spec?.bash).toEqual(
      expect.arrayContaining(["git add", "git commit"]),
    );
  });
});
