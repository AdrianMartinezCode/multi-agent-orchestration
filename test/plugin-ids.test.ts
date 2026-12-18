// Plugin ids (ADR 0154, step E1b): a plugin's entities are `<plugin>.<name>`,
// core's stay bare, and short names in a plugin's frontmatter resolve to the
// plugin first, then to core. One test per id kind of the plan's Id checks table.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { addAgentSources } from "../src/adapters/definitions/sources.ts";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import type { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import {
  parseSources,
  type Sources,
  splitEventName,
} from "../src/core/domain/sources.ts";
import { readAdaptive } from "../src/core/domain/workflows/adaptive-settings.ts";
import { prologDeps } from "../src/main/deps.ts";
import { engine, RULES_DIR } from "./prolog.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-ids-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A core project with the given agent ids, each a tiny agent; returns its agents dir. */
function coreProject(name: string, ...ids: string[]): string {
  const agentsDir = join(tmp, name, "agents");
  for (const id of ids.length > 0 ? ids : ["base"]) {
    put(
      join(agentsDir, id, "agent.md"),
      `---\nname: ${id}\ndescription: A tiny core agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nYou are ${id}.\n`,
    );
  }
  return agentsDir;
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
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n${extra}---\nBody.\n`;

describe("agent ids", () => {
  const root = plugin("ids");
  const defs = fsDefinitions(coreProject("ids-core"), [root]);

  it("gives a plugin agent <plugin>.<name> and leaves core's bare", () => {
    expect(
      defs
        .specs()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["audio.mixer", "audio.reviewer", "base"]);
  });

  it("finds a plugin agent by its dotted id only", () => {
    expect(defs.hasAgent("audio.mixer")).toBe(true);
    expect(defs.hasAgent("mixer")).toBe(false);
    expect(defs.hasAgent("audio.nobody")).toBe(false);
    expect(defs.hasAgent("other.mixer")).toBe(false);
    expect(defs.spec("audio.mixer")?.id).toBe("audio.mixer");
    expect(defs.spec("mixer")).toBeNull();
    expect(defs.spec("base")?.id).toBe("base");
  });

  it("keeps a plugin mixer and a core mixer apart", () => {
    const both = fsDefinitions(coreProject("collide", "mixer"), [root]);
    expect(both.specs().map((s) => s.id)).toEqual([
      "mixer",
      "audio.mixer",
      "audio.reviewer",
    ]);
    expect(both.spec("mixer")?.dir).toBe(
      join(tmp, "collide", "agents", "mixer"),
    );
    expect(both.spec("audio.mixer")?.dir).toBe(
      join(root.definitionsDir, "agents", "mixer"),
    );
  });

  it("resolves can_message to the plugin first, then core", () => {
    const withCore = plugin("msg", {
      "agents/mixer/agent.md": agentMd("").replace(
        "can_message: []",
        "can_message: [reviewer, base]",
      ),
    });
    const d = fsDefinitions(coreProject("msg-core"), [withCore]);
    expect(d.spec("audio.mixer")?.canMessage).toEqual([
      "audio.reviewer",
      "base",
    ]);
  });
});

describe("team lead and members", () => {
  it("has the plugin team as audio.dev with dotted lead and members", () => {
    const d = fsDefinitions(coreProject("t1"), [plugin("team1")]);
    const { teams, errors } = d.teams();
    expect(errors).toEqual([]);
    expect(teams.map((t) => t.id)).toEqual(["audio.dev"]);
    expect(teams[0]?.lead).toBe("audio.mixer");
    expect(teams[0]?.members).toEqual(["audio.mixer", "audio.reviewer"]);
    expect(d.spec("audio.mixer")).toMatchObject({
      team: "audio.dev",
      teamRole: "lead",
    });
    expect(d.spec("audio.reviewer")).toMatchObject({
      team: "audio.dev",
      teamRole: "member",
    });
  });

  it("accepts the dotted form as lead and member", () => {
    const d = fsDefinitions(coreProject("t2"), [
      plugin("team2", {
        "teams/dev/team.md":
          "---\nname: Dev\ndescription: d\nlead: audio.mixer\nmembers: [audio.reviewer]\n---\nCharter.\n",
      }),
    ]);
    const { teams, errors } = d.teams();
    expect(errors).toEqual([]);
    expect(teams[0]?.members).toEqual(["audio.mixer", "audio.reviewer"]);
  });

  it("rejects a member that is nowhere", () => {
    const d = fsDefinitions(coreProject("t3"), [
      plugin("team3", {
        "teams/dev/team.md":
          "---\nname: Dev\ndescription: d\nlead: mixer\nmembers: [nobody]\n---\nCharter.\n",
      }),
    ]);
    const [error] = d.teams().errors;
    expect(error?.field).toBe("members");
  });

  it("keeps a team folder name plain", () => {
    const d = fsDefinitions(coreProject("t4"), [
      plugin("team4", {
        "teams/audio.dev/team.md":
          "---\nname: Dev\ndescription: d\nlead: mixer\n---\nCharter.\n",
      }),
    ]);
    expect(d.teams().errors.some((e) => e.file?.includes("audio.dev"))).toBe(
      true,
    );
  });
});

describe("workflow names and a step's agent:", () => {
  const stepFile = (agent: string) =>
    `---\nname: review\ndescription: Review it\nagent: ${agent}\n---\nReview.\n`;

  it("lists the plugin's workflow as audio.change", () => {
    const d = fsDefinitions(coreProject("w1"), [plugin("wf1")]);
    const { workflows } = d.workflows();
    expect(workflows.map((w) => w.name)).toEqual(["audio.change"]);
  });

  it("gives a team's workflow to its members under the dotted name", () => {
    const d = fsDefinitions(coreProject("w2"), [plugin("wf2")]);
    expect(d.spec("audio.mixer")?.workflows?.map((w) => w.name)).toEqual([
      "audio.change",
    ]);
    expect(d.workflows().workflows[0]?.attachedBy).toEqual(["team:audio.dev"]);
  });

  it("reads a short step agent as the plugin's, a dotted one as it is", () => {
    for (const agent of ["reviewer", "audio.reviewer"]) {
      const root = plugin(`wf-step-${agent}`, {
        "workflows/change/review.md": stepFile(agent),
      });
      const d = fsDefinitions(coreProject(`wf-core-${agent}`), [root]);
      const dir = join(root.definitionsDir, "workflows", "change");
      expect(d.workflowSteps(dir).map((s) => s.agent)).toEqual([
        "audio.reviewer",
      ]);
    }
  });

  it("falls back to a core agent for a short step agent", () => {
    const root = plugin("wf-core-agent", {
      "workflows/change/review.md": stepFile("base"),
    });
    const d = fsDefinitions(coreProject("wf-core-agent-core"), [root]);
    const dir = join(root.definitionsDir, "workflows", "change");
    expect(d.workflowSteps(dir).map((s) => s.agent)).toEqual(["base"]);
  });

  it("refuses a step agent that is nowhere", () => {
    const root = plugin("wf-none", {
      "workflows/change/review.md": stepFile("audio.nobody"),
    });
    const d = fsDefinitions(coreProject("wf-none-core"), [root]);
    expect(() =>
      d.workflowSteps(join(root.definitionsDir, "workflows", "change")),
    ).toThrow(/audio\.nobody/);
  });

  it("lets a core workflow keep a plain agent check", () => {
    const agentsDir = coreProject("wf-plain");
    put(
      join(tmp, "wf-plain", "workflows", "w", "WORKFLOW.md"),
      "---\nname: w\ndescription: d\n---\n",
    );
    put(join(tmp, "wf-plain", "workflows", "w", "review.md"), stepFile("base"));
    const wf = loadWorkflow(
      join(tmp, "wf-plain", "workflows", "w"),
      1,
      agentsDir,
    );
    expect(wf.files[0]?.agent).toBe("base");
  });
});

describe("adaptive planner:", () => {
  const adaptive = (planner: string) => ({
    "workflows/plan/WORKFLOW.md": `---\nname: plan\ndescription: d\nkind: adaptive\nplanner: ${planner}\n---\nPlan.\n`,
    "workflows/plan/build.md":
      "---\nname: build\ndescription: Build it\nwhen: always\nagent: mixer\nwrites: true\n---\n",
  });

  it("reads a short planner as the plugin's and a dotted one as it is", () => {
    for (const planner of ["mixer", "audio.mixer"]) {
      const root = plugin(`ad-${planner}`, adaptive(planner));
      const d = fsDefinitions(coreProject(`ad-core-${planner}`), [root]);
      const wf = d.workflow(join(root.definitionsDir, "workflows", "plan"));
      const settings = readAdaptive(wf);
      expect(settings.planner).toBe("audio.mixer");
      expect(settings.library[0]?.agent).toBe("audio.mixer");
    }
  });

  it("falls back to a core planner", () => {
    const root = plugin("ad-core", adaptive("base"));
    const d = fsDefinitions(coreProject("ad-core-core"), [root]);
    const wf = d.workflow(join(root.definitionsDir, "workflows", "plan"));
    expect(readAdaptive(wf).planner).toBe("base");
  });

  it("keeps sizes plain", () => {
    const root = plugin("ad-sizes", {
      ...adaptive("mixer"),
      "workflows/plan/WORKFLOW.md":
        "---\nname: plan\ndescription: d\nkind: adaptive\nsizes: [audio.small, large]\n---\nPlan.\n",
    });
    const d = fsDefinitions(coreProject("ad-sizes-core"), [root]);
    let field: string | null | undefined;
    try {
      d.workflow(join(root.definitionsDir, "workflows", "plan"));
    } catch (err) {
      field = (err as AgentConfigError).field;
    }
    expect(field).toBe("sizes");
  });
});

describe("event to and names", () => {
  const empty = (): Sources => ({
    webhooks: new Map(),
    schedules: [],
    errors: [],
  });

  it("accepts a dotted agent id as a schedule's and a webhook's to", () => {
    const sources = empty();
    parseSources(
      {
        schedules: {
          tick: { to: "audio.mixer", body: "go", every: "1h" },
        },
        webhooks: { ping: { to: "audio.mixer", secretEnv: "S" } },
      },
      "config/events.json",
      { S: "secret" },
      sources,
    );
    expect(sources.errors).toEqual([]);
    expect(sources.schedules.map((s) => s.to)).toEqual(["audio.mixer"]);
    expect(sources.webhooks.get("ping")?.to).toBe("audio.mixer");
  });

  it("keeps an event name plain", () => {
    const sources = empty();
    parseSources(
      { schedules: { "a.b": { to: "base", body: "go", every: "1h" } } },
      "config/events.json",
      {},
      sources,
    );
    expect(sources.schedules).toEqual([]);
    expect(sources.errors[0]).toContain("name must be");
  });

  it("names a plugin agent's event <plugin>.<agent>.<name> and splits it back", () => {
    const root = plugin("ev", {
      "agents/mixer/events.json": JSON.stringify({
        schedules: { tick: { body: "go", every: "1h" } },
      }),
    });
    const sources = addAgentSources(
      empty(),
      join(root.definitionsDir, "agents"),
      {},
      "audio",
    );
    expect(sources.errors).toEqual([]);
    expect(sources.schedules).toHaveLength(1);
    const [tick] = sources.schedules;
    expect(tick).toMatchObject({ name: "audio.mixer.tick", to: "audio.mixer" });
    expect(splitEventName("audio.mixer.tick")).toEqual({
      agent: "audio.mixer",
      name: "tick",
    });
    expect(splitEventName("mixer.tick")).toEqual({
      agent: "mixer",
      name: "tick",
    });
  });

  it("leaves a core agent's event as <agent>.<name>", () => {
    const agentsDir = coreProject("ev-core", "base");
    put(
      join(agentsDir, "base", "events.json"),
      JSON.stringify({ schedules: { tick: { body: "go", every: "1h" } } }),
    );
    const sources = addAgentSources(empty(), agentsDir, {});
    expect(sources.schedules[0]).toMatchObject({
      name: "base.tick",
      to: "base",
    });
  });
});

describe("the gate over dotted ids", () => {
  it("knows who a plugin agent can reach and decides its messages", async () => {
    const root = plugin("gate");
    const agentsDir = coreProject("gate-core");
    const deps = prologDeps({
      engine,
      rulesDir: RULES_DIR,
      agentsDir,
      plugins: [root],
    });
    expect(deps.reaches()["audio.mixer"]).toEqual(["audio.reviewer"]);
    const spec = fsDefinitions(agentsDir, [root]).spec("audio.mixer");
    expect(spec).not.toBeNull();
    const result = await deps.gate({
      agent: "audio.mixer",
      ...(spec && { spec }),
      action: { kind: "send_message", to: "audio.reviewer", body: "hi" },
    });
    expect(result).toEqual({ decision: "allow", rule: "can_message/2" });
  });
});
