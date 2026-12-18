// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OriginChip } from "../src/components/OriginChip.tsx";
import { PluginNotices } from "../src/components/PluginBand.tsx";
import { PluginsView } from "../src/components/PluginsView.tsx";
import { PluginsContext, type PluginsLoad } from "../src/plugins.ts";
import { plugin } from "./plugin-fixtures.ts";

afterEach(cleanup);

const BROKEN = "test/fixtures/plugins/broken";
const faulty = plugin({
  id: "faulty",
  path: BROKEN,
  name: "Broken project agents",
  version: "0.0.1",
  trust: "none",
  manifestId: "broken",
  agents: [],
  errors: [
    {
      file: `${BROKEN}/.agentbus/agents/overseer/agent.md`,
      field: "manages_tasks",
      problem: "only this server's own agents may manage tasks",
    },
    {
      file: `${BROKEN}/.agentbus/plugin.md`,
      field: "id",
      problem:
        "is 'broken' but the plugin was registered as 'faulty': remove and add it again",
    },
  ],
});
const video = plugin({
  id: "video",
  path: "test/fixtures/plugins/video",
  name: "Video project agents",
  version: "0.2.0",
  trust: "none",
  agents: ["video.editor"],
  codeOff: ["video.encoder"],
  errors: [
    {
      file: "test/fixtures/plugins/video/.agentbus/agents/encoder/agent.md",
      field: "runner",
      problem: "its code is not trusted: run it",
    },
  ],
});
const audio = plugin({
  id: "audio",
  path: "test/fixtures/plugins/audio",
  name: "Audio project agents",
  agents: ["audio.mixer", "audio.reviewer"],
  teams: ["audio.dev"],
  workflows: ["audio.change"],
  skills: ["shared:audio.eq"],
  rules: [{ rule: "no_verify_skip", strength: "firm" }],
});
const ready = (...plugins: (typeof audio)[]): PluginsLoad => ({
  status: "ready",
  plugins,
});

const show = (
  load: PluginsLoad,
  selected: string | null = null,
  extra: Partial<Parameters<typeof PluginsView>[0]> = {},
) => {
  const onSelect = vi.fn();
  render(
    <PluginsContext.Provider
      value={load.status === "ready" ? load.plugins : []}
    >
      <PluginsView
        load={load}
        selected={selected}
        onSelect={onSelect}
        {...extra}
      />
    </PluginsContext.Provider>,
  );
  return onSelect;
};
const all = ready(audio, video, faulty);
const list = () => screen.getByRole("navigation", { name: "Plugins" });
const pane = () => screen.getByRole("main", { name: "Plugin" });

describe("the plugins list", () => {
  it("shows the plugins to fix first, then by id, each with chip, name, state and summary", () => {
    show(all);
    const rows = within(list()).getAllByRole("link");
    expect(rows.map((r) => r.getAttribute("href"))).toEqual([
      "/plugins/faulty",
      "/plugins/video",
      "/plugins/audio",
    ]);
    const [broken, codeOff, loaded] = rows;
    expect(broken?.textContent).toContain("Broken project agents");
    expect(broken?.textContent).toContain("broken");
    expect(broken?.textContent).toContain("no agents loaded · 2 errors");
    expect(broken?.querySelector(".dot")).toBeTruthy();
    expect(broken?.querySelector(".origin-chip")?.textContent).toBe("faulty");
    expect(codeOff?.textContent).toContain("code off");
    expect(codeOff?.textContent).toContain("2 agents, 1 off");
    expect(loaded?.textContent).toContain("loaded");
    expect(loaded?.textContent).toContain("2 agents · 1 team · 1 workflow");
  });

  it("filters by id, name and path as the human types", () => {
    show(all);
    const search = screen.getByRole("searchbox", { name: "Search plugins" });
    fireEvent.change(search, { target: { value: "vid" } });
    expect(
      within(list())
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/plugins/video"]);
    fireEvent.change(search, { target: { value: "audio project" } });
    expect(within(list()).getAllByRole("link")).toHaveLength(1);
    fireEvent.change(search, { target: { value: "nothing-like-this" } });
    expect(within(list()).queryAllByRole("link")).toHaveLength(0);
    expect(list().textContent).toContain("No plugins match");
  });

  it("picks a plugin on a plain click and marks the open one", () => {
    const onSelect = show(all, "video");
    const rows = within(list()).getAllByRole("link");
    expect(rows[1]?.getAttribute("aria-current")).toBe("page");
    expect(fireEvent.click(rows[2] as HTMLElement)).toBe(false);
    expect(onSelect).toHaveBeenCalledWith("audio");
  });

  it("ends in a footer that teaches the CLI command", () => {
    show(all);
    expect(list().textContent).toContain("3 plugins. Add one with");
    expect(
      within(list()).getByText("pnpm cli plugins add <repo>").className,
    ).toBe("cmd");
  });

  it("opens the first of the sorted list on a wide screen, without a history push", () => {
    const onSelect = show(all, null);
    expect(onSelect).toHaveBeenCalledWith("faulty", { replace: true });
  });

  it("opens nothing on a phone, where the list is the page", () => {
    const onSelect = show(all, null, { narrow: true });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("a plugin's page", () => {
  it("names a broken plugin once, with the id fix and both commands", () => {
    show(all, "faulty");
    const text = pane().textContent ?? "";
    expect(text).toContain("Manifest id");
    expect(text).toContain("broken · differs");
    expect(text).toContain("Can't load this plugin. 2 errors.");
    expect(text).toContain("manages_tasks");
    expect(text).toContain(
      "the manifest says broken, but this plugin is registered as faulty.",
    );
    expect(text).toContain("To fix the id, either:");
    expect(text).toContain("Set id: faulty in .agentbus/plugin.md");
    const cmds = [...pane().querySelectorAll(".cmd")].map((c) => c.textContent);
    expect(cmds).toContain("pnpm cli plugins remove faulty");
    expect(cmds).toContain(`pnpm cli plugins add ${BROKEN}`);
    expect(cmds).toContain("pnpm cli plugins validate faulty");
    // The agent that failed to load is listed under the manifest's id.
    const agents = within(pane()).getByRole("region", { name: "Agents" });
    expect(agents.textContent).toContain("Agents · 0 loaded");
    expect(agents.textContent).toContain("broken.overseer");
    expect(agents.textContent).toContain("not loaded");
  });

  it("gives Loading and Trust their own row, each with a labelled command", () => {
    const cases: [typeof audio, string, string, string, string][] = [
      [audio, "On", "To stop loading it:", "disable", "audio"],
      [
        plugin({ id: "off", enabled: false, agents: [] }),
        "Off",
        "To load it again:",
        "enable",
        "off",
      ],
    ];
    for (const [p, text, label, verb, id] of cases) {
      show(ready(p), id);
      const loading = within(pane()).getByText("Loading").closest(".pl-fact");
      expect(loading?.textContent).toContain(text);
      expect(loading?.textContent).toContain(label);
      expect(loading?.querySelector(".cmd")?.textContent).toBe(
        `pnpm cli plugins ${verb} ${id}`,
      );
      cleanup();
    }
    const trust = (p: typeof audio) => {
      show(ready(p), p.id);
      const row = within(pane()).getByText("Trust").closest(".pl-fact");
      const out = [
        row?.textContent ?? "",
        row?.querySelector(".cmd")?.textContent,
      ];
      cleanup();
      return out;
    };
    expect(trust(plugin({ trust: "none" }))).toEqual([
      expect.stringContaining("Not trusted: its code does not run"),
      "pnpm cli plugins trust audio",
    ]);
    expect(trust(plugin({ trust: "none" }))[0]).toContain("To run its code:");
    expect(trust(plugin({ trust: "current" }))).toEqual([
      expect.stringContaining("Trusted: its code runs"),
      "pnpm cli plugins untrust audio",
    ]);
    expect(trust(plugin({ trust: "stale" }))).toEqual([
      expect.stringContaining("Changed since trusted: its code does not run"),
      "pnpm cli plugins trust audio",
    ]);
    expect(trust(plugin({ trust: "stale" }))[0]).toContain(
      "To trust the new code:",
    );
  });

  it("says a code-off plugin's code is off in one notice, naming the agent and what runs", () => {
    show(all, "video");
    const notices = pane().querySelectorAll(".notice");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.textContent).toContain(
      "1 agent is off until you trust its code: video.encoder. Editor runs.",
    );
    expect(notices[0]?.textContent).toContain("pnpm cli plugins trust video");
    const agents = within(pane()).getByRole("region", { name: "Agents" });
    const chips = [...agents.querySelectorAll(".pl-chip")];
    const editor = chips.find((c) => c.textContent?.includes("video.editor"));
    const encoder = chips.find((c) => c.textContent?.includes("video.encoder"));
    expect(editor?.textContent).not.toContain("code off");
    expect(encoder?.textContent).toContain("code off");
  });

  it("says stale trust in its own words", () => {
    render(<PluginNotices plugin={plugin({ ...video, trust: "stale" })} />);
    expect(document.body.textContent).toContain(
      "Its code changed after you trusted it.",
    );
    expect(document.body.textContent).toContain(
      "is off until you trust it again",
    );
  });

  it("shows a plugin that is turned off with a neutral notice", () => {
    show(ready(plugin({ id: "off", enabled: false, agents: [] })), "off");
    expect(pane().textContent).toContain("Turned off.");
    expect(pane().textContent).toContain("pnpm cli plugins enable off");
  });

  it("lists what a plugin brings in five groups with counts, linking each to its page", () => {
    show(all, "audio");
    const counts = [
      "Agents",
      "Teams",
      "Workflows",
      "Shared skills",
      "Rules",
    ].map(
      (name) =>
        within(pane()).getByRole("region", { name }).querySelector("h4")
          ?.textContent,
    );
    expect(counts).toEqual([
      "Agents · 2",
      "Teams · 1",
      "Workflows · 1",
      "Shared skills · 1",
      "Rules · 1",
    ]);
    const href = (name: string) =>
      within(pane()).getByRole("link", { name }).getAttribute("href");
    expect(href("audio.mixer")).toBe("/agents/audio.mixer");
    expect(href("audio.change")).toBe("/workflows/audio.change");
    expect(href("audio.dev")).toBe("/agents");
    const rules = within(pane()).getByRole("region", { name: "Rules" });
    expect(rules.textContent).toContain("no_verify_skip");
    expect(rules.textContent).toContain("firm");
    expect(rules.textContent).toContain(
      "Applies to every agent of this plugin.",
    );
    // Skills and rules are listed, not linked.
    expect(
      within(pane()).queryByRole("link", { name: /shared:audio.eq/ }),
    ).toBeNull();
  });

  it("takes the workflows group from /api/workflows by its plugin field once that list loads", () => {
    const step = { name: "go", agent: "a", prompt: "p" };
    const wf = (name: string, plugin?: string) => ({
      name,
      description: "",
      steps: [step],
      ...(plugin && { plugin }),
    });
    show(all, "audio", {
      workflows: {
        workflows: [
          wf("ship"),
          wf("audio.change", "audio"),
          wf("video.cut", "video"),
        ],
      } as never,
    });
    const group = within(pane()).getByRole("region", { name: "Workflows" });
    expect(group.querySelector("h4")?.textContent).toBe("Workflows · 1");
    expect(
      within(group).getByRole("link", { name: "audio.change" }),
    ).toBeTruthy();
    expect(within(group).queryByRole("link", { name: "video.cut" })).toBeNull();
  });

  it("says None. for an empty group, and folds a long one behind Show all", () => {
    const many = plugin({
      workflows: Array.from({ length: 13 }, (_, i) => `audio.w${i}`),
    });
    show(ready(many), "audio");
    const wf = within(pane()).getByRole("region", { name: "Workflows" });
    expect(wf.querySelectorAll("li")).toHaveLength(12);
    fireEvent.click(within(wf).getByRole("button", { name: "Show all 13" }));
    expect(wf.querySelectorAll("li")).toHaveLength(13);
    expect(
      within(pane()).getByRole("region", { name: "Teams" }).textContent,
    ).toContain("None.");
  });

  it("has no button that registers, trusts, enables, disables or removes a plugin", () => {
    for (const id of ["faulty", "video", "audio"]) {
      show(all, id);
      const names = screen.queryAllByRole("button").map((b) => b.textContent);
      expect(
        names.filter((n) =>
          /register|trust|enable|disable|remove/i.test(n ?? ""),
        ),
      ).toEqual([]);
      cleanup();
    }
  });
});

describe("the states of the tab", () => {
  it("teaches both ways to add a plugin when none is registered, and disables search", () => {
    show(ready());
    expect(list().textContent).toContain("No plugins yet.");
    expect(
      screen.getByRole("searchbox", { name: "Search plugins" }),
    ).toHaveProperty("disabled", true);
    const text = pane().textContent ?? "";
    expect(text).toContain("No plugins yet");
    const order = ["scaffold_plugin", "validate_plugin", "register_plugin"].map(
      (t) => text.indexOf(t),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(text).toContain("pnpm cli plugins add <repo>");
    expect(text).toContain("docs/guides/plugins.md");
  });

  it("says Loading plugins… with three skeleton rows while the listing loads", () => {
    show({ status: "loading" });
    expect(pane().textContent).toContain("Loading plugins…");
    expect(list().querySelectorAll(".skeleton")).toHaveLength(3);
  });

  it("says why it could not load, and that it tries again", () => {
    show({ status: "failed", reason: "502 Bad Gateway" });
    expect(pane().textContent).toContain(
      "Could not load plugins: 502 Bad Gateway. The page tries again when it reconnects.",
    );
  });

  it("answers an id the server does not have, with the way back to all of them", () => {
    const onSelect = show(all, "nope");
    expect(pane().textContent).toContain(
      "No plugin nope on this server. It may have been removed.",
    );
    const back = within(pane()).getByRole("link", { name: "Show all plugins" });
    expect(back.getAttribute("href")).toBe("/plugins");
    fireEvent.click(back);
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("moves focus to the title after a row is picked", () => {
    const view = (id: string) => (
      <PluginsView load={all} selected={id} onSelect={() => {}} />
    );
    const { rerender } = render(view("faulty"));
    fireEvent.click(within(list()).getAllByRole("link")[2] as HTMLElement);
    rerender(view("audio"));
    expect(document.activeElement?.tagName).toBe("H2");
    expect(document.activeElement?.textContent).toBe("Audio project agents");
  });
});

describe("the origin chip", () => {
  const withPlugins = (node: React.ReactNode) =>
    render(
      <PluginsContext.Provider value={[audio]}>{node}</PluginsContext.Provider>,
    );

  it("is a span by default, so the other tabs keep their chips", () => {
    withPlugins(<OriginChip plugin="audio" />);
    const chip = document.querySelector(".origin-chip");
    expect(chip?.tagName).toBe("SPAN");
    expect(chip?.getAttribute("title")).toBe(
      "From plugin audio · test/fixtures/plugins/audio",
    );
  });

  it("links to the plugin's page when asked", () => {
    withPlugins(<OriginChip plugin="audio" link />);
    const chip = screen.getByRole("link");
    expect(chip.getAttribute("href")).toBe("/plugins/audio");
    expect(chip.getAttribute("title")).toBe(
      "Open plugin audio · test/fixtures/plugins/audio",
    );
  });

  it("shows nothing for core, linked or not", () => {
    withPlugins(<OriginChip plugin="core" link />);
    expect(document.querySelector(".origin-chip")).toBeNull();
  });
});
