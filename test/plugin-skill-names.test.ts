// The skill names handed to Claude Code are unique per plugin (ADR 0154,
// decision 11, and ADR 0155). Claude names every local plugin after its
// folder, so two `shared/` folders are both `shared` and their `eq` skills
// collapse into one `shared:eq`. A plugin's skills are therefore copied to
// `<server>/data/plugin-skills/<name>/`, a folder named for what the prompt and
// the gate's `own_skill/2` say, and that folder is what Claude loads.
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { claudeSkillPlugins } from "../src/adapters/claude/skill-plugins.ts";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { agentFacts } from "../src/adapters/swipl/facts.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { qualifiedSkill } from "../src/core/domain/skills.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-names-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const skillMd = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`;

const agentMd = (skills: string) =>
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\nskills: [${skills}]\n---\nBody.\n`;

/** One server: a core agent with core `eq`, and two plugins, each with its own `eq`. */
function server() {
  const root = join(tmp, `server-${n++}`);
  const agentsDir = join(root, "agents");
  put(join(agentsDir, "base", "agent.md"), agentMd("shared:eq, own"));
  put(
    join(agentsDir, "base", "skills", "own", "SKILL.md"),
    skillMd("own", "Base's own."),
  );
  put(
    join(root, "shared", "skills", "eq", "SKILL.md"),
    skillMd("eq", "The core eq."),
  );
  const plugins = ["audio", "video"].map((id): PluginRoot => {
    const repoDir = join(tmp, `${id}-${n++}`);
    cpSync(FIXTURE, repoDir, { recursive: true });
    const defs = join(repoDir, ".agentbus");
    put(
      join(defs, "plugin.md"),
      `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\ndescription: d\n---\n`,
    );
    put(
      join(defs, "shared", "skills", "eq", "SKILL.md"),
      skillMd("eq", `The ${id} eq.`),
    );
    put(
      join(defs, "agents", "mixer", "agent.md"),
      agentMd(`shared:eq, shared:${id}.eq, eq`),
    );
    put(
      join(defs, "agents", "mixer", "skills", "eq", "SKILL.md"),
      skillMd("eq", `The ${id} mixer's own eq.`),
    );
    rmSync(join(defs, "agents", "reviewer"), { recursive: true });
    // A second agent of the plugin, listing another of its shared skills.
    put(
      join(defs, "shared", "skills", "pan", "SKILL.md"),
      skillMd("pan", `The ${id} pan.`),
    );
    put(join(defs, "agents", "other", "agent.md"), agentMd(`shared:${id}.pan`));
    put(join(defs, "agents", "other", "SOUL.md"), "Soul.\n");
    return { definitionsDir: defs, repoDir, serverRoot: root };
  });
  const specs = loadAllAgents(agentsDir, plugins).map((a) => a.load());
  const spec = (id: string): AgentSpec => {
    const found = specs.find((s) => s.id === id);
    if (!found) throw new Error(`no agent ${id}`);
    return found;
  };
  return { root, spec };
}

/** The plugin's own `shared/` folder, where a plugin agent's `shared:<plugin>.eq` is read from. */
const sharedDirOf = (spec: AgentSpec): string =>
  spec.skills?.find((k) => k.name === `shared:${spec.plugin}.eq`)?.sharedDir ??
  "";

/** What Claude Code would call each skill: `<folder name of the plugin>:<skill>`, for the folders handed to it. */
function claudeNames(spec: AgentSpec): string[] {
  return claudeSkillPlugins(spec).flatMap((dir) =>
    readdirSync(join(dir, "skills")).map(
      (skill) => `${basename(dir)}:${skill}`,
    ),
  );
}

describe("qualifiedSkill", () => {
  it.each([
    ["base", "own", "base:own"],
    ["base", "shared:eq", "shared:eq"],
    ["audio.mixer", "eq", "audio.mixer:eq"],
    ["audio.mixer", "shared:eq", "shared:eq"],
    ["audio.mixer", "shared:audio.eq", "shared.audio:eq"],
  ])("names %s's %s as %s", (agent, listed, claude) => {
    expect(qualifiedSkill(agent, listed)).toBe(claude);
  });
});

describe("the skill names handed to Claude", () => {
  it("never collide: core, and two plugins each with eq, shared and own", () => {
    const { spec } = server();
    const all = [spec("base"), spec("audio.mixer"), spec("video.mixer")];
    const asked = all.flatMap((s) =>
      (s.skills ?? []).map((k) => qualifiedSkill(s.id, k.name)),
    );
    expect(asked).toEqual([
      "shared:eq",
      "base:own",
      "shared:eq",
      "shared.audio:eq",
      "audio.mixer:eq",
      "shared:eq",
      "shared.video:eq",
      "video.mixer:eq",
    ]);
    // Distinct for each agent, and the two plugins' never coincide, or with core's.
    for (const s of all) {
      const names = (s.skills ?? []).map((k) => qualifiedSkill(s.id, k.name));
      expect(new Set(names).size).toBe(names.length);
    }
    const plugin = (id: string) =>
      (spec(id).skills ?? [])
        .map((k) => qualifiedSkill(id, k.name))
        .filter((name) => name !== "shared:eq");
    expect(
      plugin("audio.mixer").filter((x) => plugin("video.mixer").includes(x)),
    ).toEqual([]);
  });

  it("are the names of the folders Claude loads, one plugin folder each", () => {
    const { root, spec } = server();
    for (const id of ["base", "audio.mixer", "video.mixer"]) {
      const agent = spec(id);
      const asked = (agent.skills ?? []).map((k) => qualifiedSkill(id, k.name));
      expect(claudeNames(agent).sort()).toEqual(asked.sort());
    }
    const audio = claudeSkillPlugins(spec("audio.mixer"));
    const video = claudeSkillPlugins(spec("video.mixer"));
    expect(audio.filter((d) => video.includes(d))).toEqual([
      join(root, "shared"),
    ]);
    expect(audio.map((d) => basename(d)).sort()).toEqual([
      "audio.mixer",
      "shared",
      "shared.audio",
    ]);
    expect(
      readFileSync(
        join(
          audio.find((d) => basename(d) === "shared.audio") ?? "",
          "skills",
          "eq",
          "SKILL.md",
        ),
        "utf8",
      ),
    ).toContain("The audio eq.");
    expect(
      readFileSync(
        join(
          video.find((d) => basename(d) === "shared.video") ?? "",
          "skills",
          "eq",
          "SKILL.md",
        ),
        "utf8",
      ),
    ).toContain("The video eq.");
  });

  it("are staged under the server's data/plugin-skills, never in the plugin's repo", () => {
    const { root, spec } = server();
    const dirs = claudeSkillPlugins(spec("audio.mixer"));
    const staged = dirs.filter((d) => basename(d) !== "shared");
    expect(staged.length).toBe(2);
    const base = join(root, "data", "plugin-skills");
    for (const d of staged) expect(d.startsWith(`${base}/`)).toBe(true);
    expect(staged.map((d) => dirname(d)).sort()).toEqual(
      [base, join(base, ".shared", "audio.mixer")].sort(),
    );
  });

  it("keep each agent's shared skills apart, so alternating turns never rebuild a running agent's folder", () => {
    const { spec } = server();
    const mixer = spec("audio.mixer");
    const other = spec("audio.other");
    const sharedOf = (s: AgentSpec) =>
      claudeSkillPlugins(s).find((d) => basename(d) === "shared.audio") ?? "";
    const dir = sharedOf(mixer);
    expect(readdirSync(join(dir, "skills"))).toEqual(["eq"]);
    const inode = lstatSync(join(dir, "skills", "eq", "SKILL.md")).ino;
    const otherDir = sharedOf(other);
    // Claude still sees one plugin named for the plugin, in a folder of its own.
    expect(otherDir).not.toBe(dir);
    expect(readdirSync(join(otherDir, "skills"))).toEqual(["pan"]);
    // Alternate turns: the first agent's folder is not replaced or emptied.
    for (let i = 0; i < 3; i++) {
      expect(sharedOf(mixer)).toBe(dir);
      expect(sharedOf(other)).toBe(otherDir);
      expect(readdirSync(join(dir, "skills"))).toEqual(["eq"]);
      expect(readdirSync(join(otherDir, "skills"))).toEqual(["pan"]);
    }
    expect(lstatSync(join(dir, "skills", "eq", "SKILL.md")).ino).toBe(inode);
  });

  it("leave a core agent on its own folder and core's shared one", () => {
    const { root, spec } = server();
    expect(claudeSkillPlugins(spec("base"))).toEqual([
      spec("base").dir,
      join(root, "shared"),
    ]);
    expect(existsSync(join(root, "data", "plugin-skills"))).toBe(false);
  });

  it("copy only the skills the agent lists, and no link", () => {
    const { root, spec } = server();
    const audio = spec("audio.mixer");
    const shared = sharedDirOf(audio);
    put(
      join(shared, "skills", "unlisted", "SKILL.md"),
      skillMd("unlisted", "Not listed."),
    );
    put(join(shared, "skills", "eq", "notes.md"), "notes\n");
    symlinkSync(
      join(root, "agents", "base", "agent.md"),
      join(shared, "skills", "eq", "link.md"),
    );
    const dir =
      claudeSkillPlugins(audio).find((d) => basename(d) === "shared.audio") ??
      "";
    expect(readdirSync(join(dir, "skills"))).toEqual(["eq"]);
    expect(readdirSync(join(dir, "skills", "eq")).sort()).toEqual([
      "SKILL.md",
      "notes.md",
    ]);
    expect(
      lstatSync(join(dir, "skills", "eq", "SKILL.md")).isSymbolicLink(),
    ).toBe(false);
  });

  it("follow the plugin's skill when it changes", () => {
    const { spec } = server();
    const audio = spec("audio.mixer");
    const dir =
      claudeSkillPlugins(audio).find((d) => basename(d) === "shared.audio") ??
      "";
    const src = join(sharedDirOf(audio), "skills", "eq", "SKILL.md");
    writeFileSync(src, skillMd("eq", "The audio eq, edited."));
    expect(claudeSkillPlugins(audio)).toContain(dir);
    expect(
      readFileSync(join(dir, "skills", "eq", "SKILL.md"), "utf8"),
    ).toContain("edited");
  });
});

describe("the own_skill facts of a plugin agent", () => {
  it("hold the names Claude uses, so the gate allows the Skill call", () => {
    const { spec } = server();
    const facts = agentFacts([spec("audio.mixer"), spec("base")])
      .filter((f) => f.name === "own_skill")
      .map((f) => f.args.join(" "));
    expect(facts).toContain("audio.mixer shared.audio:eq");
    expect(facts).toContain("audio.mixer audio.mixer:eq");
    expect(facts).toContain("audio.mixer shared:eq");
    // The plugin's skill never matches core's name, and core's agent has no plugin skill.
    expect(facts).not.toContain("audio.mixer shared.video:eq");
    expect(facts).not.toContain("base shared.audio:eq");
  });
});
