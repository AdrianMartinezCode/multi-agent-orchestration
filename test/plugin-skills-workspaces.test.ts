// Skills, workspaces and the plugin fact of a plugin's agents (ADR 0154, step
// E1b): `shared:<plugin>.<name>` is the plugin's shared skill, `shared:<name>`
// is always core's, a plugin never overrides a core skill; a plugin agent
// works in the plugin's repo and only inside the manifest's workspaces.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { agentFacts } from "../src/adapters/swipl/facts.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { skillPlugins } from "../src/core/domain/skills.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-skills-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const skillMd = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`;

/** A core project with `base` and the core shared skills `ctl` and `eq`; returns its agents dir. */
function coreProject(name: string): string {
  const root = join(tmp, name);
  put(
    join(root, "agents", "base", "agent.md"),
    "---\nname: Base\ndescription: A tiny core agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\nskills: [shared:eq]\n---\nYou are base.\n",
  );
  put(
    join(root, "shared", "skills", "ctl", "SKILL.md"),
    skillMd("ctl", "The core ctl skill."),
  );
  put(
    join(root, "shared", "skills", "eq", "SKILL.md"),
    skillMd("eq", "The core eq skill."),
  );
  return join(root, "agents");
}

/** A copy of the audio fixture with `files` (paths below `.agentbus/`) written over it. */
function plugin(name: string, files: Record<string, string> = {}): PluginRoot {
  const repoDir = join(tmp, name);
  cpSync(FIXTURE, repoDir, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    put(join(repoDir, ".agentbus", path), text);
  }
  return {
    definitionsDir: join(repoDir, ".agentbus"),
    repoDir,
    serverRoot: repo,
  };
}

const agentMd = (extra = "") =>
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\ncan_message: []\n${extra}---\nBody.\n`;

function load(agentsDir: string, roots: PluginRoot[], id: string) {
  const agent = loadAllAgents(agentsDir, roots).find((a) => a.id === id);
  if (!agent) throw new Error(`no agent ${id}`);
  return agent.load();
}

describe("a plugin's shared skills", () => {
  it("resolves shared:audio.eq to the plugin's folder", () => {
    const agentsDir = coreProject("own");
    const root = plugin("own-audio");
    const spec = load(agentsDir, [root], "audio.mixer");
    expect(spec.skills).toEqual([
      {
        name: "shared:audio.eq",
        description: expect.stringContaining("equalizer"),
        shared: true,
        sharedDir: join(root.definitionsDir, "shared"),
      },
    ]);
  });

  it("resolves shared:<core name> from a plugin agent to the core skill", () => {
    const agentsDir = coreProject("core-name");
    const root = plugin("core-name-audio", {
      "agents/mixer/agent.md": agentMd("skills: [shared:eq]\n"),
    });
    const spec = load(agentsDir, [root], "audio.mixer");
    expect(spec.skills).toEqual([
      expect.objectContaining({
        name: "shared:eq",
        description: "The core eq skill.",
        sharedDir: join(dirname(agentsDir), "shared"),
      }),
    ]);
    expect(skillPlugins(spec.dir, spec.skills ?? [])).toEqual([
      join(dirname(agentsDir), "shared"),
    ]);
  });

  it("never overrides a core skill: the same folder name is two skills", () => {
    const agentsDir = coreProject("override");
    const root = plugin("override-audio", {
      "shared/skills/ctl/SKILL.md": skillMd("ctl", "The plugin ctl skill."),
      "agents/mixer/agent.md": agentMd(
        "skills: [shared:ctl, shared:audio.ctl]\n",
      ),
    });
    const spec = load(agentsDir, [root], "audio.mixer");
    expect(spec.skills?.map((s) => [s.name, s.description])).toEqual([
      ["shared:ctl", "The core ctl skill."],
      ["shared:audio.ctl", "The plugin ctl skill."],
    ]);
    expect(skillPlugins(spec.dir, spec.skills ?? [])).toEqual([
      join(dirname(agentsDir), "shared"),
      join(root.definitionsDir, "shared"),
    ]);
    // A core agent still gets its own core skill.
    const base = load(agentsDir, [root], "base");
    expect(base.skills?.[0]?.description).toBe("The core eq skill.");
  });

  it("refuses another plugin's shared skill, naming file and field", () => {
    const agentsDir = coreProject("other");
    const root = plugin("other-audio", {
      "agents/mixer/agent.md": agentMd("skills: [shared:video.eq]\n"),
    });
    expect(() => load(agentsDir, [root], "audio.mixer")).toThrow(
      /agent\.md.*skills.*video\.eq/s,
    );
  });

  it("refuses a plugin's skill in a core agent", () => {
    const agentsDir = coreProject("core-agent");
    put(
      join(agentsDir, "base", "agent.md"),
      agentMd("skills: [shared:audio.eq]\n"),
    );
    expect(() => load(agentsDir, [plugin("core-agent-audio")], "base")).toThrow(
      /skills/,
    );
  });

  it("drops only the agent with the bad skill; the rest of the plugin loads", () => {
    const agentsDir = coreProject("scoped");
    const root = plugin("scoped-audio", {
      "agents/mixer/agent.md": agentMd("skills: [shared:video.eq]\n"),
    });
    const ids = fsDefinitions(agentsDir, [root])
      .specs()
      .map((s) => s.id)
      .sort();
    expect(ids).toEqual(["audio.reviewer", "base"]);
  });
});

describe("a plugin agent's workspaces", () => {
  it("defaults the workspace to the plugin's repo", () => {
    const agentsDir = coreProject("ws-default");
    const root = plugin("ws-default-audio", {
      "agents/mixer/agent.md": agentMd(),
    });
    expect(load(agentsDir, [root], "audio.mixer").workspace).toBe(
      resolve(root.repoDir),
    );
  });

  it("accepts workspaces inside the manifest's", () => {
    const agentsDir = coreProject("ws-inside");
    const root = plugin("ws-inside-audio", {
      "plugin.md":
        "---\nid: audio\nname: Audio\nversion: 0.1.0\ndescription: d\nworkspaces: [src, docs]\n---\n",
      "agents/mixer/agent.md": agentMd(
        "workspace: src\nworkspaces: [src/dsp, docs]\n",
      ),
    });
    const spec = load(agentsDir, [root], "audio.mixer");
    expect(spec.workspace).toBe(join(root.repoDir, "src"));
    expect(spec.workspaces).toEqual([
      join(root.repoDir, "src", "dsp"),
      join(root.repoDir, "docs"),
    ]);
  });

  it("refuses a workspace outside the manifest's, naming file and field", () => {
    const agentsDir = coreProject("ws-outside");
    const root = plugin("ws-outside-audio", {
      "plugin.md":
        "---\nid: audio\nname: Audio\nversion: 0.1.0\ndescription: d\nworkspaces: [src]\n---\n",
      "agents/mixer/agent.md": agentMd("workspace: src\nworkspaces: [docs]\n"),
    });
    expect(() => load(agentsDir, [root], "audio.mixer")).toThrow(
      /mixer[/\\]agent\.md.*workspaces.*docs/s,
    );
  });

  it("refuses a workspace that leaves the repo, and a single workspace outside", () => {
    const agentsDir = coreProject("ws-leave");
    const root = plugin("ws-leave-audio", {
      "agents/mixer/agent.md": agentMd("workspace: ../elsewhere\n"),
      "agents/reviewer/agent.md": agentMd("workspaces: [~]\n"),
    });
    expect(() => load(agentsDir, [root], "audio.mixer")).toThrow(/workspace/);
    expect(() => load(agentsDir, [root], "audio.reviewer")).toThrow(
      /workspaces/,
    );
  });

  it("leaves core and the plugin's other agents loading", () => {
    const agentsDir = coreProject("ws-scoped");
    const root = plugin("ws-scoped-audio", {
      "agents/mixer/agent.md": agentMd("workspace: ../elsewhere\n"),
    });
    const ids = fsDefinitions(agentsDir, [root])
      .specs()
      .map((s) => s.id)
      .sort();
    expect(ids).toEqual(["audio.reviewer", "base"]);
  });
});

describe("the plugin of an agent", () => {
  it("is on a plugin agent's spec, and undefined on core's", () => {
    const agentsDir = coreProject("of");
    const root = plugin("of-audio");
    expect(load(agentsDir, [root], "audio.mixer").plugin).toBe("audio");
    expect(load(agentsDir, [root], "base").plugin).toBeUndefined();
  });

  it("gives plugin_of/2 for a plugin agent and none for core", () => {
    const agentsDir = coreProject("facts");
    const root = plugin("facts-audio");
    const specs = [
      load(agentsDir, [root], "audio.mixer"),
      load(agentsDir, [root], "base"),
    ];
    const of = agentFacts(specs).filter((f) => f.name === "plugin_of");
    expect(of).toEqual([{ name: "plugin_of", args: ["audio.mixer", "audio"] }]);
  });
});
