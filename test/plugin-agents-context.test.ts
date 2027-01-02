// What a core agent sees of a plugin's agents (ADR 0164): its context lists the
// agents of the plugin whose repo its task works in, and nothing else. Two
// throwaway plugins, `audio` and `text`, and `list_agents` filtered the same way.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAllAgents } from "../src/adapters/out/definitions/agents.ts";
import { ListAgentsQuery } from "../src/core/agent/queries/list-agents/list-agents.query.ts";
import { ListAgentsUseCase } from "../src/core/agent/queries/list-agents/list-agents.use-case.ts";
import { ListTeamsQuery } from "../src/core/agent/queries/list-teams/list-teams.query.ts";
import { ListTeamsUseCase } from "../src/core/agent/queries/list-teams/list-teams.use-case.ts";
import type { Caller } from "../src/core/shared/caller.ts";
import { AGENTS } from "./definitions.ts";
import { fsProject, type TestProject } from "./support/agents.ts";

const listTeams = (
  project: TestProject,
  agents: ReturnType<ListAgentsUseCase["execute"]>,
  scoped: boolean,
) =>
  new ListTeamsUseCase(project.teams).execute(
    new ListTeamsQuery(agents, scoped),
  );

const listAgents = (
  deps: { project: TestProject },
  caller: Caller,
  opts: { workspace?: string } = {},
) =>
  new ListAgentsUseCase(deps.project.agents).execute(
    new ListAgentsQuery(caller, opts.workspace),
  );

import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { withTurnContext } from "../src/features/context.ts";

const CORE = join(import.meta.dirname, "..");
const MEMORY = mkdtempSync(join(tmpdir(), "pctx-mem-"));

/** A plugin repo with the named agents and a team of them, the first leading. */
function plugin(id: string, agents: string[]): PluginRoot & { repo: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), `pctx-${id}-`)));
  const defs = join(repo, ".agentbus");
  mkdirSync(defs, { recursive: true });
  writeFileSync(
    join(defs, "plugin.md"),
    `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\nworkspaces: [.]\n---\nAgents.\n`,
  );
  for (const agent of agents) {
    mkdirSync(join(defs, "agents", agent), { recursive: true });
    writeFileSync(
      join(defs, "agents", agent, "agent.md"),
      `---\nname: ${agent}\ndescription: The ${id} ${agent}. Use for ${agent} work.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\naccepts_tasks_from: ["*"]\ncan_message: []\nbash: [ls]\n---\nYou work.\n`,
    );
  }
  mkdirSync(join(defs, "teams", "crew"), { recursive: true });
  writeFileSync(
    join(defs, "teams", "crew", "team.md"),
    `---\nname: Crew\ndescription: The ${id} crew.\nlead: ${agents[0]}\nmembers: [${agents.join(", ")}]\n---\nWork together.\n`,
  );
  return { definitionsDir: defs, repoDir: repo, serverRoot: CORE, repo };
}

const AUDIO = plugin("audio", ["mixer", "helper"]);
const TEXT = plugin("text", ["x"]);
const ROOTS = [AUDIO, TEXT];
const OTHER_REPO = realpathSync(mkdtempSync(join(tmpdir(), "pctx-core-")));

/** The context a core agent gets for a turn of a task working in `workspace`. */
function contextOf(id: string, workspace: string | undefined): string {
  const agent = loadAllAgents(AGENTS, ROOTS, MEMORY).find((a) => a.id === id);
  if (!agent) throw new Error(`no agent ${id}`);
  const store = {
    tasks: {
      ofThread: (thread: string) => ({
        id: thread.slice("task:".length),
        agent: id,
        ...(workspace && { workspace }),
      }),
    },
  };
  return withTurnContext(
    agent.load(),
    store.tasks as never,
    "task:t1",
    agent.memoryRoot,
    agent.pluginAgentsOf,
  ).featureContext;
}

describe("a core agent's context in a plugin's repo (ADR 0164)", () => {
  it("lists only that plugin's agents", () => {
    const text = contextOf("builder", AUDIO.repo);
    expect(text).toContain("## This workspace's plugin: audio");
    expect(text).toContain("- `audio.mixer`: The audio mixer.");
    expect(text).toContain("- `audio.helper`: The audio helper.");
    expect(text).not.toContain("text.x");
  });

  it("does so from a folder inside the repo too", () => {
    const text = contextOf("builder", join(AUDIO.repo, "src"));
    expect(text).toContain("`audio.mixer`");
  });

  it("shows nothing in another plugin's repo for the first plugin", () => {
    const text = contextOf("builder", TEXT.repo);
    expect(text).toContain("## This workspace's plugin: text");
    expect(text).not.toContain("audio.");
  });

  it("shows no section in a repo that is no plugin's", () => {
    expect(contextOf("builder", OTHER_REPO)).not.toContain(
      "This workspace's plugin",
    );
  });

  it("shows no section without a task workspace", () => {
    expect(contextOf("builder", undefined)).not.toContain(
      "This workspace's plugin",
    );
  });

  it("tells a team lead it may hand a step to one of them", () => {
    const hint =
      "hand a step to one of them when it fits better than a team member";
    expect(contextOf("lead", AUDIO.repo)).toContain(hint);
    expect(contextOf("builder", AUDIO.repo)).not.toContain(hint);
  });

  it("gives a plugin's own agent no section", () => {
    expect(contextOf("audio.mixer", AUDIO.repo)).not.toContain(
      "This workspace's plugin",
    );
  });
});

describe("list_agents with a workspace (ADR 0164)", () => {
  const defs = fsProject(AGENTS, ROOTS);
  const deps = { project: defs } as never;
  const caller = "external:s";

  it("without a workspace lists every plugin's agents and teams", () => {
    const agents = listAgents(deps, caller);
    expect(agents.some((a) => a.id.startsWith("audio."))).toBe(true);
    expect(agents.some((a) => a.id.startsWith("text."))).toBe(true);
  });

  it("leaves out the agents and teams of plugins whose repo does not hold it", () => {
    const agents = listAgents(deps, caller, { workspace: AUDIO.repo });
    expect(agents.some((a) => a.id.startsWith("audio."))).toBe(true);
    expect(agents.some((a) => a.id.startsWith("text."))).toBe(false);
    expect(agents.some((a) => a.id === "lead")).toBe(true);
    const teams = listTeams(defs, agents, true);
    expect(teams.some((t) => t.lead.startsWith("audio."))).toBe(true);
    expect(teams.some((t) => t.lead.startsWith("text."))).toBe(false);
    expect(teams.some((t) => t.id === "dev")).toBe(true);
  });

  it("leaves out every plugin's agents for a workspace in none", () => {
    const agents = listAgents(deps, caller, { workspace: OTHER_REPO });
    expect(agents.some((a) => a.id.includes("."))).toBe(false);
    expect(
      listTeams(defs, agents, true).some((t) => t.lead.includes(".")),
    ).toBe(false);
  });
});
