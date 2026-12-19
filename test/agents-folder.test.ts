// The checklist in docs/guides/adding-an-agent.md, run over the real
// `agents/` folder (ADR 0074) and over the agents of the fixture plugin
// (ADR 0154). The server leaves a broken agent out without failing, so a
// mistake in a new agent would otherwise go unnoticed.
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type FsAgent,
  loadAgents,
  loadAllAgents,
} from "../src/adapters/definitions/agents.ts";
import { loadTeams } from "../src/adapters/definitions/teams.ts";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { systemMessage } from "../src/core/app/context.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";
import { prolog } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const AUDIO: PluginRoot = {
  definitionsDir: join(FIXTURE, ".agentbus"),
  repoDir: FIXTURE,
  serverRoot: ROOT,
};

const agents = loadAgents(AGENTS);

/** What the checks run over: the agents of one plugin (core has none), and who else exists. */
type Subject = {
  label: string;
  /** The id prefix of the agents: empty for core, `<plugin>.` for a plugin. */
  prefix: string;
  plugins: PluginRoot[];
  agents: FsAgent[];
};

const subjects: Subject[] = [
  { label: "core", prefix: "", plugins: [], agents },
  {
    label: "plugin audio",
    prefix: "audio.",
    plugins: [AUDIO],
    agents: loadAllAgents(AGENTS, [AUDIO]).filter((a) =>
      a.id.startsWith("audio."),
    ),
  },
];

function loadable(list: FsAgent[]): AgentSpec[] {
  return list.flatMap((a) => {
    try {
      return [a.load()];
    } catch {
      return [];
    }
  });
}

describe.each(subjects)("$label agents", (subject) => {
  const { prefix, plugins } = subject;
  const members = subject.agents;

  it("has agents", () => {
    expect(members.length).toBeGreaterThan(0);
    for (const a of members) expect(a.id.startsWith(prefix)).toBe(true);
  });

  it.each(members.map((a) => [a.id, a] as const))("%s loads", (_id, agent) => {
    expect(() => agent.load()).not.toThrow();
  });

  it.each(members.map((a) => [a.id, a] as const))(
    "%s loads its rules/*.pl, if any (ADR 0083)",
    async (id, agent) => {
      const { gate } = prolog(AGENTS, { plugins });
      const spec = agent.load();
      const result = await gate({ agent: id, action: { kind: "turn" }, spec });
      expect(result.rule).not.toBe("rules_error/0");
    },
  );

  it.each(members.map((a) => [a.id, a] as const))(
    "%s loads its agent.ts, if any (ADR 0082)",
    async (_id, agent) => {
      await expect(agent.loadWithCode()).resolves.toBeDefined();
    },
  );

  const specs = loadable(members);
  // Every agent the server would know beside these: core's and each plugin's.
  const ids = new Set(
    loadable(loadAllAgents(AGENTS, plugins)).map((s) => s.id),
  );

  describe.each(specs.map((s) => [s.id, s] as const))("%s", (_id, spec) => {
    it("has a lowercase folder name usable as a Prolog atom", () => {
      const folder = basename(spec.dir);
      expect(folder).toMatch(/^[a-z][a-z0-9_-]*$/);
      expect(spec.id).toBe(`${prefix}${folder}`);
    });

    it("has a one-line description", () => {
      expect(spec.description?.trim()).toBeTruthy();
      expect(spec.description).not.toContain("\n");
    });

    it("describes what it returns and when to use it, briefly (ADR 0076)", () => {
      expect(spec.description?.length ?? 0).toBeLessThanOrEqual(300);
      expect(spec.description).toMatch(/\bUse (when|before|after|to)\b/);
    });

    it("has a system prompt", () => {
      expect(spec.systemPrompt.trim()).not.toBe("");
    });

    it("has a short SOUL.md with voice and stance, not procedure (ADR 0098)", () => {
      expect(spec.soul, "agents/<id>/SOUL.md").toBeTruthy();
      expect(spec.soul?.length ?? 0).toBeLessThanOrEqual(1200);
      expect(spec.soul).toMatch(/^# Soul: /);
      expect(spec.soul).toContain("**Stance.**");
      expect(spec.soul).toContain("**Voice.**");
      expect(spec.soul).not.toMatch(/^\d+\. /m);
    });

    it("messages only agents that exist, never itself", () => {
      for (const to of spec.canMessage) {
        expect(ids, `can_message: ${to}`).toContain(to);
        expect(to).not.toBe(spec.id);
      }
    });

    it("accepts tasks only from callers that can exist", () => {
      for (const from of spec.acceptsTasksFrom ?? []) {
        const known =
          from === "*" ||
          from === "human" ||
          from.startsWith("external:") ||
          ids.has(from);
        expect(known, `accepts_tasks_from: ${from}`).toBe(true);
      }
    });

    it("keeps Claude-only fields on Claude agents", () => {
      if (spec.route === "claude-code") return;
      expect(spec.bash).toEqual([]);
      expect(spec.web).toBe(false);
      expect(spec.subagents ?? false).toBe(false);
      expect(spec.effort).toBeUndefined();
      expect(spec.runner).toBe("native");
    });

    it("does not read the human's Claude notes, or only with read (ADR 0151)", () => {
      const { claudeMemory } = spec as { claudeMemory?: string };
      expect(claudeMemory === undefined || claudeMemory === "read").toBe(true);
      expect(claudeMemory).toBeUndefined();
    });

    it("lists Bash prefixes without shell syntax", () => {
      for (const command of spec.bash) {
        expect(command, `bash: ${command}`).not.toMatch(/[;&|`<>]|\$\(/);
      }
    });
  });
});

describe("agents/ onboarding", () => {
  const specs = loadable(agents);

  it.each(["onboarding-lead", "advocate", "onboard-researcher"])(
    "%s is an agent that loads",
    (id) => {
      expect(specs.map((s) => s.id)).toContain(id);
    },
  );

  it("team:onboarding loads, led by onboarding-lead, with advocate and onboard-researcher", () => {
    const team = loadTeams(AGENTS).teams.find((t) => t.id === "onboarding");
    expect(team?.lead).toBe("onboarding-lead");
    expect(team?.members).toEqual(
      expect.arrayContaining(["advocate", "onboard-researcher"]),
    );
  });
});

describe("agents/ workflows", () => {
  const specs = loadable(agents);

  it("every workflow folder loads, and the lead's prompt names dev-change (ADR 0108)", () => {
    const shared = join(ROOT, "workflows");
    const names = readdirSync(shared, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    expect(names).toContain("dev-change");
    for (const name of names) {
      expect(() => loadWorkflow(join(shared, name), 1, AGENTS)).not.toThrow();
    }
    const lead = specs.find((s) => s.id === "lead");
    expect(lead && systemMessage(lead)).toContain("- `dev-change`: ");
  });

  it("ops's server-health runbook loads, routes by group, and ops's prompt names it", () => {
    const wf = loadWorkflow(
      join(ROOT, "agents/ops/workflows/server-health"),
      1,
      AGENTS,
    );
    const router = renderRouter(wf, "server-health");
    expect(router).toContain("## checks");
    expect(router).toContain("## protocols");
    expect(router).not.toContain("## Files");
    expect(router).not.toContain("## Sub-workflows");
    expect(router.indexOf("- checks/server.md — ")).toBeGreaterThan(-1);
    expect(router.indexOf("- checks/server.md — ")).toBeLessThan(
      router.indexOf("- checks/worktrees.md — "),
    );
    const ops = specs.find((s) => s.id === "ops");
    expect(ops && systemMessage(ops)).toContain("- `server-health`: ");
  });
});
