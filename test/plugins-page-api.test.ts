// What the page needs to tell a plugin's agents from this project's (ADR 0154,
// epic E5): `plugin` on `/api/agents` and `/api/teams`, and `codeOff` on
// `/api/plugins` for the agents whose code is not trusted; `plugin` on
// `/api/workflows` and plugin agents' notes on `/api/memory` (ADR 0158).
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { FilePluginRegistry } from "../src/features/plugins/adapters/file-registry.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "page-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const FIXTURES = join(import.meta.dirname, "fixtures", "plugins");

let h: Harness;
beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [] });
});
afterEach(() => h.cleanup());

const entry = (id: string, path: string, trustedHash = "") => ({
  id,
  path,
  enabled: true,
  trustedHash,
  workspaces: [],
  addedAt: "2026-12-18T00:00:00.000Z",
});

/** A registry file listing the fixtures, an app reading it, and a getter. */
function appOver(entries: ReturnType<typeof entry>[], memoryRoot?: string) {
  const file = join(h.root, "data", "plugins.json");
  mkdirSync(join(h.root, "data"), { recursive: true });
  new FilePluginRegistry(file).write(entries);
  const agentsDir = join(h.root, "agents");
  const roots: PluginRoot[] = entries.map((e) => ({
    definitionsDir: join(e.path, ".agentbus"),
    repoDir: e.path,
    serverRoot: h.root,
    ...(e.trustedHash && { trustedHash: e.trustedHash }),
  }));
  const app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    pluginsFile: file,
    definitions: fsDefinitions(agentsDir, roots),
    ...(memoryRoot !== undefined && { memoryRoot }),
    ...prolog(agentsDir),
  });
  return async <T>(path: string): Promise<T> =>
    (await (
      await app.request(`${BASE}${path}`, { headers: auth })
    ).json()) as T;
}

type Listed = { plugins: { id: string; codeOff: string[]; trust: string }[] };

describe("GET /api/plugins codeOff", () => {
  it("names the code agents that do not run for want of trust, and only those", async () => {
    const get = appOver([
      entry("audio", join(FIXTURES, "audio")),
      entry("video", join(FIXTURES, "video")),
      entry("broken", join(FIXTURES, "broken")),
    ]);
    const { plugins } = await get<Listed>("/api/plugins");
    const by = Object.fromEntries(plugins.map((p) => [p.id, p.codeOff]));
    expect(by).toEqual({ audio: [], video: ["video.encoder"], broken: [] });
  });

  it("keeps naming it when the trusted code changed (stale)", async () => {
    const repo = join(h.root, "video-repo");
    cpSync(join(FIXTURES, "video"), repo, { recursive: true });
    const hash = pluginCodeHash(join(repo, ".agentbus"));
    writeFileSync(
      join(repo, ".agentbus", "agents", "encoder", "agent.ts"),
      "export default { tools: [], edited: true };\n",
    );
    const get = appOver([entry("video", repo, hash)]);
    const { plugins } = await get<Listed>("/api/plugins");
    expect(plugins[0]).toMatchObject({
      trust: "stale",
      codeOff: ["video.encoder"],
    });
  });

  it("is empty once the code is trusted", async () => {
    const hash = pluginCodeHash(join(FIXTURES, "video", ".agentbus"));
    const get = appOver([entry("video", join(FIXTURES, "video"), hash)]);
    const { plugins } = await get<Listed>("/api/plugins");
    expect(plugins[0]).toMatchObject({ trust: "current", codeOff: [] });
  });
});

type Brings = {
  plugins: {
    id: string;
    teams: string[];
    workflows: string[];
    skills: string[];
    rules: { rule: string; strength: string }[];
    manifestId: string | null;
    addedAt: string;
    workspaces: string[];
  }[];
};

describe("GET /api/plugins says what each plugin brings", () => {
  it("lists teams, workflows, shared skills and rules by their full names", async () => {
    const get = appOver([
      entry("audio", join(FIXTURES, "audio")),
      entry("video", join(FIXTURES, "video")),
    ]);
    const { plugins } = await get<Brings>("/api/plugins");
    const audio = plugins.find((p) => p.id === "audio");
    expect(audio).toMatchObject({
      teams: ["audio.dev"],
      workflows: ["audio.change"],
      skills: ["shared:audio.eq"],
      rules: [{ rule: "no_verify_skip", strength: "firm" }],
      manifestId: null,
      addedAt: "2026-12-18T00:00:00.000Z",
    });
    expect(plugins.find((p) => p.id === "video")).toMatchObject({
      teams: [],
      workflows: [],
      skills: [],
      rules: [],
    });
  });

  it("gives a rule named without parameters the default strength", async () => {
    const repo = join(h.root, "rules-repo");
    cpSync(join(FIXTURES, "audio"), repo, { recursive: true });
    const manifest = join(repo, ".agentbus", "plugin.md");
    writeFileSync(
      manifest,
      "---\nid: audio\nname: Audio\nversion: 0.1.0\nrules:\n  - no_verify_skip\n---\nAudio.\n",
    );
    const get = appOver([entry("audio", repo)]);
    const { plugins } = await get<Brings>("/api/plugins");
    expect(plugins[0]?.rules).toEqual([
      { rule: "no_verify_skip", strength: "default" },
    ]);
  });

  it("names the manifest's id when the plugin was registered under another", async () => {
    const get = appOver([entry("faulty", join(FIXTURES, "broken"))]);
    const { plugins } = await get<Brings>("/api/plugins");
    expect(plugins[0]?.manifestId).toBe("broken");
  });

  it("brings nothing from a plugin that does not load", async () => {
    const get = appOver([entry("gone", join(h.root, "nowhere"))]);
    const { plugins } = await get<Brings>("/api/plugins");
    expect(plugins[0]).toMatchObject({
      teams: [],
      workflows: [],
      skills: [],
      rules: [],
      manifestId: null,
    });
  });
});

describe("the page's listings carry the plugin", () => {
  it("marks a plugin's agents, and leaves core's unmarked", async () => {
    const get = appOver([entry("audio", join(FIXTURES, "audio"))]);
    const agents = await get<{ id: string; plugin?: string }[]>("/api/agents");
    const mixer = agents.find((a) => a.id === "audio.mixer");
    expect(mixer?.plugin).toBe("audio");
    const core = agents.filter((a) => !a.id.includes("."));
    expect(core.length).toBeGreaterThan(0);
    for (const a of core) expect("plugin" in a).toBe(false);
  });

  it("lists an untrusted code agent as an error card carrying its plugin", async () => {
    const get = appOver([entry("video", join(FIXTURES, "video"))]);
    const agents =
      await get<{ id: string; plugin?: string; error?: string }[]>(
        "/api/agents",
      );
    expect(agents.find((a) => a.id === "video.encoder")).toMatchObject({
      plugin: "video",
      error: expect.stringContaining("trust"),
    });
    expect(agents.find((a) => a.id === "video.editor")?.plugin).toBe("video");
  });

  it("serves a plugin agent's details, as it does core's", async () => {
    const get = appOver([entry("audio", join(FIXTURES, "audio"))]);
    const mixer = await get<{
      id: string;
      error?: string;
      definition: { frontmatter?: { id: string; team?: string } };
      workflows: string[];
    }>("/api/agents/audio.mixer");
    expect(mixer.error).toBeUndefined();
    expect(mixer.id).toBe("audio.mixer");
    expect(mixer.definition.frontmatter).toMatchObject({
      id: "audio.mixer",
      team: "audio.dev",
    });
    const reviewer = await get<{ id: string }>("/api/agents/audio.reviewer");
    expect(reviewer.id).toBe("audio.reviewer");
  });

  it("still answers 404 for an agent no folder holds", async () => {
    const get = appOver([entry("audio", join(FIXTURES, "audio"))]);
    expect(await get<{ error: string }>("/api/agents/audio.nobody")).toEqual({
      error: "no agent 'audio.nobody'",
    });
  });

  it("marks a plugin's teams, and leaves core's unmarked", async () => {
    const get = appOver([entry("audio", join(FIXTURES, "audio"))]);
    const teams = await get<{ id: string; plugin?: string }[]>("/api/teams");
    expect(teams.find((t) => t.id === "audio.dev")?.plugin).toBe("audio");
    for (const t of teams.filter((t) => !t.id.includes("."))) {
      expect("plugin" in t).toBe(false);
    }
  });

  it("marks a plugin's workflows, and leaves core's unmarked", async () => {
    const get = appOver([entry("audio", join(FIXTURES, "audio"))]);
    const { workflows } = await get<{
      workflows: { name: string; plugin?: string }[];
    }>("/api/workflows");
    expect(workflows.find((w) => w.name === "audio.change")?.plugin).toBe(
      "audio",
    );
    for (const w of workflows.filter((w) => !w.name.includes("."))) {
      expect("plugin" in w).toBe(false);
    }
    const detail = await get<{ plugin?: string }>(
      "/api/workflows/audio.change",
    );
    expect(detail.plugin).toBe("audio");
  });

  it("lists a plugin agent's notes in the memory overview", async () => {
    const memory = join(h.root, "memory");
    mkdirSync(join(memory, "audio.mixer", "role"), { recursive: true });
    writeFileSync(
      join(memory, "audio.mixer", "role", "gain.md"),
      "---\nname: gain\ndescription: how gain changes are made\n---\n\n- Ramp gain.\n",
    );
    const get = appOver([entry("audio", join(FIXTURES, "audio"))], memory);
    const { roles } = await get<{ roles: { agent: string }[] }>("/api/memory");
    expect(roles.map((r) => r.agent)).toContain("audio.mixer");
  });
});
