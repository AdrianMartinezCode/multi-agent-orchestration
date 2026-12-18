import { describe, expect, it } from "vitest";
import { indexWord, metaText, pluginState, stateWord } from "../src/plugins.ts";
import { pluginGroups, recipientOptions } from "../src/teams.ts";
import type { AgentCard, PluginView, TeamView } from "../src/wire.ts";

const agent = (id: string, plugin?: string): AgentCard => ({
  id,
  ...(plugin && { plugin }),
  state: "idle",
  pending: 0,
  queued: 0,
});
const team = (id: string, members: string[], plugin?: string): TeamView => ({
  id,
  ...(plugin && { plugin }),
  name: `Team ${id}`,
  description: "",
  lead: members[0] as string,
  members,
  workflows: [],
});
const plugin = (over: Partial<PluginView> = {}): PluginView => ({
  id: "audio",
  path: "repos/audio",
  enabled: true,
  trustedHash: "",
  workspaces: [],
  addedAt: "",
  name: "Audio",
  version: "0.1.0",
  trust: "current",
  broken: null,
  agents: ["audio.mixer"],
  errors: [],
  codeOff: [],
  ...over,
});

const agents = [
  agent("lead"),
  agent("loner"),
  agent("audio.mixer", "audio"),
  agent("audio.solo", "audio"),
];
const teams = [
  team("dev", ["lead"]),
  team("audio.dev", ["audio.mixer"], "audio"),
];

describe("pluginGroups", () => {
  it("puts core first, as rosterGroups shows it, then a band per plugin", () => {
    const [core, audio, off] = pluginGroups(agents, teams, [
      plugin(),
      plugin({ id: "off", enabled: false, agents: [] }),
    ]);
    expect(core?.id).toBeUndefined();
    expect(core?.groups.map((g) => g.team?.id)).toEqual(["dev", undefined]);
    expect(core?.groups[1]?.agents.map((a) => a.id)).toEqual(["loner"]);
    expect(audio?.id).toBe("audio");
    // The plugin's own team, then its own "No team".
    expect(audio?.groups.map((g) => g.agents.map((a) => a.id))).toEqual([
      ["audio.mixer"],
      ["audio.solo"],
    ]);
    // A plugin with no agents still gets its band.
    expect(off).toMatchObject({ id: "off", groups: [] });
  });

  it("shows no card for a broken plugin, and one for each code agent that is off", () => {
    const broken = plugin({ broken: "repo not found at repos/audio" });
    expect(pluginGroups(agents, teams, [broken])[1]?.groups).toEqual([]);
    const codeOff = plugin({ codeOff: ["audio.enc"] });
    const cards = pluginGroups(agents, teams, [codeOff])[1]?.groups.flatMap(
      (g) => g.agents.map((a) => a.id),
    );
    expect(cards).toContain("audio.enc");
  });

  it("groups by the agents' plugin field until the listing answers", () => {
    const groups = pluginGroups(agents, teams, null);
    expect(groups.map((g) => g.id)).toEqual([undefined, "audio"]);
    expect(groups[1]?.plugin).toBeUndefined();
  });
});

describe("recipientOptions", () => {
  it("names a plugin's groups after the plugin", () => {
    expect(recipientOptions(agents, teams).groups.map((g) => g.label)).toEqual([
      "Team dev",
      "No team",
      "audio · Team audio.dev",
      "audio · No team",
    ]);
  });
});

describe("one count for a plugin's agents", () => {
  // `video` lists 1 agent that loads and has a code agent that is off: its band shows 2 cards.
  const video = plugin({
    id: "video",
    agents: ["video.editor"],
    codeOff: ["video.encoder"],
  });
  const videoAgents = [agent("video.editor", "video")];

  it("counts the code-off card, in the band's cards", () => {
    const [, band] = pluginGroups(videoAgents, [], [video]);
    const shown = (band?.groups ?? []).reduce(
      (sum, g) => sum + g.agents.length,
      0,
    );
    expect(shown).toBe(2);
  });

  it("gives the head and the index that count, not the loaded agents'", () => {
    expect(metaText(video, 2)).toBe("v0.1.0 · 2 agents");
    expect(indexWord(video, 2)).toBe("2 · code off");
    expect(metaText(plugin(), 1)).toBe("v0.1.0 · 1 agent");
    expect(indexWord(plugin(), 1)).toBe("1");
  });

  it("falls back to the loaded agents when no count is given", () => {
    expect(metaText(plugin())).toBe("v0.1.0 · 1 agent");
    expect(indexWord(plugin())).toBe("1");
  });
});

describe("a plugin's state", () => {
  const trustError = (file: string) => ({
    file,
    field: "runner",
    problem: "its code is not trusted: run it",
  });
  it("is the first that applies: broken, errors, off, code off, loaded", () => {
    expect(pluginState(plugin())).toBe("loaded");
    expect(pluginState(plugin({ enabled: false }))).toBe("off");
    expect(pluginState(plugin({ codeOff: ["audio.enc"] }))).toBe("code-off");
    expect(
      pluginState(
        plugin({ errors: [{ file: "f", field: null, problem: "p" }] }),
      ),
    ).toBe("errors");
    expect(
      pluginState(
        plugin({
          agents: [],
          errors: [{ file: "f", field: null, problem: "p" }],
        }),
      ),
    ).toBe("broken");
    expect(pluginState(plugin({ broken: "gone" }))).toBe("broken");
  });

  it("leaves the trust error of code that is off to the code-off notice", () => {
    const p = plugin({
      codeOff: ["audio.enc"],
      errors: [trustError("repos/audio/.agentbus/agents/enc/agent.md")],
    });
    expect(pluginState(p)).toBe("code-off");
    expect(stateWord(p)).toBe("code off");
  });

  it("counts errors with a singular", () => {
    const one = { file: "f", field: null, problem: "p" };
    expect(stateWord(plugin({ errors: [one] }))).toBe("1 error");
    expect(stateWord(plugin({ errors: [one, one] }))).toBe("2 errors");
  });
});
