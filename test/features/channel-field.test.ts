// The `channel` frontmatter key of agent.md and team.md: a boolean, true when
// left out.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadAllAgents } from "../../src/adapters/out/definitions/agents.ts";
import { FsAgentFolderReader } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { loadTeams } from "../../src/adapters/out/definitions/teams.ts";
import { FindAgentQuery } from "../../src/core/agent/queries/find-agent/find-agent.query.ts";
import { FindAgentUseCase } from "../../src/core/agent/queries/find-agent/find-agent.use-case.ts";
import { LoadTeamsUseCase } from "../../src/core/agent/queries/load-teams/load-teams.use-case.ts";
import type { PluginRoot } from "../../src/core/plugin/domain/model/plugin-root.ts";
import { DefinitionChannelSettingReader } from "../../src/features/channels/adapters/out/agent/definition-channel-setting.reader.ts";
import { FsPluginSourceReader } from "../../src/features/plugins/adapters/out/fs/fs-plugin-source.reader.ts";
import { pluginFormat } from "../../src/features/plugins/domain/model/format.ts";
import { ValidatePluginQuery } from "../../src/features/plugins/queries/validate-plugin/validate-plugin.query.ts";
import { ValidatePluginUseCase } from "../../src/features/plugins/queries/validate-plugin/validate-plugin.use-case.ts";
import { FakeEntries } from "../core/plugins/fakes.ts";
import { fsProject } from "../support/agents.ts";

const repo = join(import.meta.dirname, "..", "..");
const tmp = mkdtempSync(join(tmpdir(), "channel-field-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const agentMd = (extra = "") =>
  `---\nrunner: native\nmodel: fake\n${extra}---\nYou are an agent.\n`;

const teamMd = (lead: string, member: string, extra = "") =>
  `---\nname: T\ndescription: Does things.\nlead: ${lead}\nmembers: [${member}]\n${extra}---\nCharter.\n`;

/** A project with agents a (with `agentExtra`) and b, and team t with `teamExtra`. */
function project(agentExtra = "", teamExtra = ""): string {
  const root = join(tmp, `core-${n++}`);
  const agents = join(root, "agents");
  put(join(agents, "a", "agent.md"), agentMd(agentExtra));
  put(join(agents, "b", "agent.md"), agentMd());
  put(join(root, "teams", "t", "team.md"), teamMd("a", "b", teamExtra));
  return agents;
}

const specOf = (agents: string, id = "a") =>
  new FsAgentFolderReader({ dir: join(agents, id) }).load() as object;

const pluginAgentMd = (extra = "") =>
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\ncan_message: []\n${extra}---\nBody.\n`;

/** A plugin `p` with a team t of agents mixer and reviewer. */
function plugin(agentExtra: string, teamExtra: string): PluginRoot {
  const repoDir = join(tmp, `plugin-${n++}`);
  const defs = join(repoDir, ".agentbus");
  put(
    join(defs, "plugin.md"),
    "---\nid: p\nname: p\nversion: 0.1.0\ndescription: d\n---\n",
  );
  for (const [id, extra] of [
    ["mixer", agentExtra],
    ["reviewer", ""],
  ] as const) {
    put(join(defs, "agents", id, "agent.md"), pluginAgentMd(extra));
    put(join(defs, "agents", id, "SOUL.md"), "Calm.\n");
  }
  put(
    join(defs, "teams", "t", "team.md"),
    teamMd("mixer", "reviewer", teamExtra),
  );
  return { definitionsDir: defs, repoDir, serverRoot: repo };
}

/** What validate_plugin says of the plugin's folder, read by the real source. */
const validate = (root: PluginRoot) =>
  new ValidatePluginUseCase(
    new FakeEntries(),
    new FsPluginSourceReader({ home: tmp, coreAgentsDir: project() }),
    { ids: () => [] },
    repo,
  ).execute(new ValidatePluginQuery(root.repoDir));

describe("channel in agent.md", () => {
  it("keeps channel false in the spec", () => {
    expect(specOf(project("channel: false\n"))).toMatchObject({
      channel: false,
    });
  });

  it("keeps channel true in the spec", () => {
    expect(specOf(project("channel: true\n"))).toMatchObject({
      channel: true,
    });
  });

  it("leaves the spec without channel when it is left out", () => {
    expect(specOf(project())).not.toHaveProperty("channel");
  });

  it("refuses a channel that is not a boolean, naming the field", () => {
    const agents = project('channel: "no"\n');
    expect(() => specOf(agents)).toThrow(
      expect.objectContaining({
        field: "channel",
        message: expect.stringMatching(/must be true or false/),
      }),
    );
  });

  it("still leaves another feature key set to false out of the spec", () => {
    expect(specOf(project("judges_evals: false\n"))).not.toHaveProperty(
      "judgesEvals",
    );
  });
});

describe("channel in team.md", () => {
  it("keeps channel false in Team.fields", () => {
    const { teams, errors } = loadTeams(project("", "channel: false\n"));
    expect(errors).toEqual([]);
    expect(teams[0]?.fields).toEqual({ channel: false });
  });

  it("refuses a channel that is not a boolean, naming the field", () => {
    const { teams, errors } = loadTeams(project("", 'channel: "no"\n'));
    expect(teams).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.field).toBe("channel");
    expect(errors[0]?.message).toMatch(/must be true or false/);
  });
});

describe("channel in a plugin", () => {
  it("passes validate_plugin and loads with channel false", () => {
    const root = plugin("channel: false\n", "channel: false\n");
    expect(validate(root).errors).toEqual([]);
    const { agents, teams } = fsProject(project(), [root]);
    expect(agents.find("p.mixer")).toMatchObject({ channel: false });
    const team = teams.all().teams.find((t) => t.id === "p.t");
    expect(team?.fields).toEqual({ channel: false });
  });

  it("reports a channel that is not a boolean as a problem", () => {
    const root = plugin('channel: "no"\n', 'channel: "no"\n');
    const problem = expect.stringMatching(/must be true or false/);
    expect(validate(root).errors).toEqual([
      expect.objectContaining({ field: "channel", problem }),
      expect.objectContaining({ field: "channel", problem }),
    ]);
  });
});

describe("plugin_format", () => {
  it.each([
    ".agentbus/agents/<name>/agent.md",
    ".agentbus/teams/<name>/team.md",
  ])("tells of channel: false in the entry of %s", (path) => {
    const entry = pluginFormat(["manages_tasks"]).layout.find(
      (l) => l.path === path,
    );
    expect(entry?.what).toContain("`channel: false`");
  });
});

describe("the agents of this repo", () => {
  it("keeps the reviewing and judging agents, and no other, off channels", () => {
    const off = loadAllAgents(join(repo, "agents"), [])
      .map((a) => a.load() as { id: string; channel?: boolean })
      .filter((s) => s.channel === false)
      .map((s) => s.id);
    expect(off.sort()).toEqual(
      [
        "reviewer",
        "verifier",
        "advocate",
        "bug-crawler",
        "model-evaluator",
        "eval-auditor",
        "eval-judge",
        "eval-labeller",
      ].sort(),
    );
  });
});

describe("DefinitionChannelSettingReader over real definitions", () => {
  it("answers false for an agent and a team with channel false", () => {
    const agents = project("channel: false\n", "channel: false\n");
    const { agents: repository, teams } = fsProject(agents);
    const find = new FindAgentUseCase(repository);
    expect(find.execute(new FindAgentQuery("a"))).not.toBeNull();
    const setting = new DefinitionChannelSettingReader(
      find,
      new LoadTeamsUseCase(teams),
    );
    expect(setting.takesPart("a")).toBe(false);
    expect(setting.takesPart("b")).toBe(true);
    expect(setting.opensChannel("t")).toBe(false);
  });
});
