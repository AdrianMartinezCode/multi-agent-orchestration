// The plugin manifest `<definitionsDir>/plugin.md` and loading it from a list of
// plugin roots (ADR 0154, step E1b). The parse is pure; reading and loading go
// through the files.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readPluginManifest } from "../src/adapters/definitions/plugin-manifest.ts";
import { loadPlugins } from "../src/adapters/definitions/plugins.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import { parsePluginManifest } from "../src/core/domain/plugin-manifest.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const FIXTURE_ROOT: PluginRoot = {
  definitionsDir: join(FIXTURE, ".agentbus"),
  repoDir: FIXTURE,
  serverRoot: repo,
};

const tmp = mkdtempSync(join(tmpdir(), "plugin-manifest-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
/** A plugin root in a fresh temp folder whose `plugin.md` holds `text` (none when undefined). */
function rootWith(text?: string): PluginRoot {
  const dir = join(tmp, `p${counter++}`);
  const definitionsDir = join(dir, ".agentbus");
  mkdirSync(definitionsDir, { recursive: true });
  if (text !== undefined)
    writeFileSync(join(definitionsDir, "plugin.md"), text);
  return { definitionsDir, repoDir: dir, serverRoot: repo };
}

const valid = {
  id: "audio",
  name: "Audio",
  version: "1.2.3",
  description: "d",
};
const FILE = "/x/.agentbus/plugin.md";
const parse = (data: unknown, body = "") =>
  parsePluginManifest(data, body, FILE);

/** The AgentConfigError the call throws; fails the test when it throws nothing else. */
function failure(run: () => unknown): AgentConfigError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(AgentConfigError);
    return err as AgentConfigError;
  }
  throw new Error("expected an AgentConfigError, nothing was thrown");
}

describe("parsePluginManifest", () => {
  it("reads the required fields and defaults contributes, rules and workspaces", () => {
    expect(parse(valid)).toEqual({
      id: "audio",
      name: "Audio",
      version: "1.2.3",
      description: "d",
      contributes: {},
      rules: [],
      workspaces: ["."],
    });
  });

  it("keeps what contributes, rules and workspaces say", () => {
    const manifest = parse({
      ...valid,
      contributes: { agents: ["a"], teams: ["t"], workflows: ["w"] },
      rules: [{ any: "thing" }],
      workspaces: [".", "sub"],
    });
    expect(manifest.contributes).toEqual({
      agents: ["a"],
      teams: ["t"],
      workflows: ["w"],
    });
    expect(manifest.rules).toEqual([{ any: "thing" }]);
    expect(manifest.workspaces).toEqual([".", "sub"]);
  });

  it("takes the description from the frontmatter when it is a non-empty string", () => {
    expect(parse(valid, "from the body").description).toBe("d");
  });

  it("takes the trimmed body as the description when the frontmatter has none", () => {
    const { description: _, ...noDescription } = valid;
    expect(parse(noDescription, "\n  from the body  \n").description).toBe(
      "from the body",
    );
  });

  it("takes the body as the description when the frontmatter one is blank", () => {
    expect(parse({ ...valid, description: "  " }, "body").description).toBe(
      "body",
    );
  });

  it("rejects a manifest with no description in the frontmatter or the body", () => {
    const { description: _, ...noDescription } = valid;
    const err = failure(() => parse(noDescription, "  \n"));
    expect(err.field).toBe("description");
    expect(err.file).toBe(FILE);
  });

  it.each(["audio", "a", "a-b-1", "0", "x".repeat(32)])(
    "accepts id %s",
    (id) => {
      expect(parse({ ...valid, id }).id).toBe(id);
    },
  );

  it.each(["Audio", "has space", "under_score", "", "x".repeat(33), "dot.ted"])(
    "rejects id %j",
    (id) => {
      const err = failure(() => parse({ ...valid, id }));
      expect(err.field).toBe("id");
      expect(err.file).toBe(FILE);
    },
  );

  it.each(["core", "agent", "team", "external", "shared", "plugin"])(
    "rejects the reserved id %s",
    (id) => {
      expect(failure(() => parse({ ...valid, id })).field).toBe("id");
    },
  );

  it("rejects a missing id and an id that is not a string", () => {
    const { id: _, ...noId } = valid;
    expect(failure(() => parse(noId)).field).toBe("id");
    expect(failure(() => parse({ ...valid, id: 7 })).field).toBe("id");
  });

  it.each(["name", "version"])("requires %s", (field) => {
    const data: Record<string, unknown> = { ...valid };
    delete data[field];
    expect(failure(() => parse(data)).field).toBe(field);
  });

  it.each(["name", "version"])("rejects an empty %s", (field) => {
    expect(failure(() => parse({ ...valid, [field]: "  " })).field).toBe(field);
  });

  it("rejects a version YAML read as a number", () => {
    const err = failure(() => parse({ ...valid, version: 1.0 }));
    expect(err.field).toBe("version");
  });

  it.each([
    ["contributes is a list", { contributes: ["agents"] }],
    ["contributes.agents is not a list", { contributes: { agents: "a" } }],
    ["contributes.teams has a non-string", { contributes: { teams: [1] } }],
    ["contributes.workflows is a map", { contributes: { workflows: {} } }],
  ])("rejects %s", (_name, extra) => {
    expect(failure(() => parse({ ...valid, ...extra })).field).toBe(
      "contributes",
    );
  });

  it("rejects rules that are not a list", () => {
    expect(failure(() => parse({ ...valid, rules: "r" })).field).toBe("rules");
  });

  it.each([".", { a: 1 }, [1], [null]])(
    "rejects workspaces %j",
    (workspaces) => {
      expect(failure(() => parse({ ...valid, workspaces })).field).toBe(
        "workspaces",
      );
    },
  );

  it.each([[null], [undefined], [["a"]], ["text"], [3]])(
    "rejects data that is not a mapping (%j) with no field",
    (data) => {
      const err = failure(() => parse(data));
      expect(err.field).toBeNull();
      expect(err.file).toBe(FILE);
    },
  );

  it("names the file and the field in the message", () => {
    const err = failure(() => parse({ ...valid, name: "" }));
    expect(err.message).toContain(FILE);
    expect(err.message).toContain("name");
  });
});

describe("readPluginManifest", () => {
  it("reads plugin.md of a definitions folder", () => {
    expect(readPluginManifest(FIXTURE_ROOT.definitionsDir)).toEqual({
      id: "audio",
      name: "Audio project agents",
      version: "0.1.0",
      description:
        "Agents that work on the audio project: a mixer that changes DSP code and a reviewer.",
      contributes: {},
      rules: [{ no_verify_skip: { strength: "firm" } }],
      workspaces: ["."],
    });
  });

  it("throws not found, naming plugin.md, when the file is missing", () => {
    const { definitionsDir } = rootWith();
    const err = failure(() => readPluginManifest(definitionsDir));
    expect(err.file).toBe(join(definitionsDir, "plugin.md"));
    expect(err.message).toContain("not found");
  });

  it("throws naming the file when there is no frontmatter", () => {
    const { definitionsDir } = rootWith("just text\n");
    const err = failure(() => readPluginManifest(definitionsDir));
    expect(err.file).toBe(join(definitionsDir, "plugin.md"));
  });

  it("throws naming the file when the YAML is bad", () => {
    const { definitionsDir } = rootWith("---\nid: [unclosed\n---\nbody\n");
    const err = failure(() => readPluginManifest(definitionsDir));
    expect(err.file).toBe(join(definitionsDir, "plugin.md"));
  });

  it("throws naming the field when the manifest is invalid", () => {
    const { definitionsDir } = rootWith(
      "---\nid: Bad Id\nname: n\nversion: '1'\n---\nbody\n",
    );
    const err = failure(() => readPluginManifest(definitionsDir));
    expect(err.file).toBe(join(definitionsDir, "plugin.md"));
    expect(err.field).toBe("id");
  });
});

describe("loadPlugins", () => {
  const manifest = (id: string) =>
    `---\nid: ${id}\nname: ${id}\nversion: '1'\n---\nplugin ${id}\n`;

  it("loads no plugins from no roots", () => {
    expect(loadPlugins([])).toEqual({ plugins: [], errors: [] });
  });

  it("loads the manifest of a root with its agents folder", () => {
    const { plugins, errors } = loadPlugins([FIXTURE_ROOT]);
    expect(errors).toEqual([]);
    expect(plugins).toHaveLength(1);
    expect(plugins[0]?.manifest.id).toBe("audio");
    expect(plugins[0]?.root).toEqual(FIXTURE_ROOT);
    expect(plugins[0]?.agentsDir).toBe(
      join(FIXTURE_ROOT.definitionsDir, "agents"),
    );
  });

  it("keeps the order of the roots", () => {
    const roots = [rootWith(manifest("zeta")), rootWith(manifest("alpha"))];
    const { plugins, errors } = loadPlugins(roots);
    expect(errors).toEqual([]);
    expect(plugins.map((p) => p.manifest.id)).toEqual(["zeta", "alpha"]);
  });

  it("reports a root whose manifest fails and loads the others", () => {
    const broken = rootWith("---\nid: Bad Id\nname: n\nversion: '1'\n---\nx\n");
    const { plugins, errors } = loadPlugins([broken, FIXTURE_ROOT]);
    expect(plugins.map((p) => p.manifest.id)).toEqual(["audio"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(AgentConfigError);
    expect(errors[0]?.file).toBe(join(broken.definitionsDir, "plugin.md"));
  });

  it("reports a root with no plugin.md", () => {
    const missing = rootWith();
    const { plugins, errors } = loadPlugins([missing]);
    expect(plugins).toEqual([]);
    expect(errors.map((e) => e.file)).toEqual([
      join(missing.definitionsDir, "plugin.md"),
    ]);
  });

  it("skips a second root with an id already loaded, as a duplicate", () => {
    const first = rootWith(manifest("same"));
    const second = rootWith(manifest("same"));
    const { plugins, errors } = loadPlugins([first, second]);
    expect(plugins.map((p) => p.root)).toEqual([first]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.field).toBe("id");
    expect(errors[0]?.message).toContain("duplicate");
    expect(errors[0]?.file).toBe(join(second.definitionsDir, "plugin.md"));
  });
});
