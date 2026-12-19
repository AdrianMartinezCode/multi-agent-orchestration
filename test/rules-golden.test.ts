// The gate's decisions over the project's real agents/ and teams/, recorded
// before the rules are reorganised into core, features, lib, team and agent
// layers. Every agent folder (sorted) is asked every case in
// test/rules-golden-cases.ts, and each answer is "<decision> <rule>": both
// must stay identical through the reorganisation, except in the commits that
// change a case on purpose.
// GOLDEN_RECORD=1 rewrites test/rules-golden.json (then run pnpm format):
// `pnpm golden:record test/rules-golden.test.ts`.
//
// The specs are read once from agents/ and teams/ as the server reads them,
// so team_member/2 and team_lead/2 exist. The workdir is fixed, so no
// machine path reaches a decision. Editing an agent's frontmatter or rules,
// or a team, changes this golden on purpose: re-record it.
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { golden } from "./features/golden.ts";
import { prolog } from "./prolog.ts";
import { AGENTS, casesFor, specs } from "./rules-golden-cases.ts";

// The gate reads every spec on each decision; reading the agents/ folder
// thousands of times takes minutes, so it is read once here and shared.
vi.mock("../src/adapters/definitions/agents.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/definitions/agents.ts")
    >();
  const cache = new Map<string, AgentSpec[]>();
  return {
    ...real,
    loadSpecs: (root: string, memoryRoot?: string) => {
      const key = `${root}\n${memoryRoot ?? ""}`;
      let specs = cache.get(key);
      if (!specs) {
        specs = real.loadSpecs(root, memoryRoot);
        cache.set(key, specs);
      }
      return specs;
    },
  };
});

const PLUGIN_FIXTURE = join(
  import.meta.dirname,
  "fixtures",
  "plugins",
  "audio",
);

const check = golden(join(import.meta.dirname, "rules-golden.json"));

/** Whether the next decision has an approved grant (the `granted` fact). */
let grant = false;
// The fixture audio plugin (ADR 0154): its agents are `audio.mixer` and
// `audio.reviewer`, and its rules come from plugin.md and mixer/agent.md.
const AUDIO: PluginRoot = {
  definitionsDir: join(PLUGIN_FIXTURE, ".agentbus"),
  repoDir: PLUGIN_FIXTURE,
  serverRoot: join(import.meta.dirname, ".."),
};
const { gate } = prolog(AGENTS, {
  granted: () => grant,
  plugins: [AUDIO],
});

describe("the gate's decisions over the real agents/ and teams/", () => {
  it("loads the agents with their teams, as the server does", () => {
    const team = (id: string) => specs.find((s) => s.id === id)?.team;
    expect(team("builder")).toBe("dev");
    expect(team("lead")).toBe("dev");
    expect(team("ml-engineer")).toBe("ml");
    expect(team("ux-evaluator")).toBe("ui");
    expect(team("researcher")).toBeUndefined();
    expect(specs.length).toBeGreaterThan(10);
  });

  it.each(specs.map((s) => [s.id, s] as const))(
    "%s",
    async (id, spec) => {
      const answers: Record<string, string> = {};
      for (const [label, make] of casesFor(id)) {
        const { granted = false, ...made } = make(spec);
        grant = granted;
        const result = await gate({
          agent: id,
          action: { kind: "turn" },
          spec,
          ...made,
        });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      grant = false;
      check(id, answers);
    },
    60_000,
  );
});

// A few cases for the plugin's agents, on purpose and small: the mixer's own
// edit_only (named audio.mixer:own_area) and the plugin-wide no_verify_skip
// (firm, so it reaches both agents). Each answer is "<decision> <rule>".
describe("the gate's decisions over the fixture audio plugin's agents", () => {
  const defs = fsDefinitions(AGENTS, [AUDIO]);
  const edit = (rel: string) => (workspace: string) => ({
    action: {
      kind: "tool" as const,
      tool: "Edit",
      input: { file_path: join(workspace, rel) },
    },
  });
  const bash = (command: string) => () => ({
    action: { kind: "tool" as const, tool: "Bash", input: { command } },
  });
  const PLUGIN_CASES: [string, (workspace: string) => Partial<GateInput>][] = [
    ["Edit src/audio/eq.ts", edit("src/audio/eq.ts")],
    ["Edit runs/t_1/out.md", edit("runs/t_1/out.md")],
    ["Edit src/ui/x.ts", edit("src/ui/x.ts")],
    ["bash git status", bash("git status")],
    ["bash git commit -m fix", bash("git commit -m fix")],
    ["send to reviewer", () => ({ action: send("audio.reviewer") })],
    ["send to builder", () => ({ action: send("builder") })],
  ];
  // The fixture's agents may not commit, so these ask the same agent with
  // `git` added to its bash list: only no_verify_skip tells the two apart.
  const GIT_CASES: [string, (workspace: string) => Partial<GateInput>][] = [
    ["bash git commit -m fix (bash: git)", bash("git commit -m fix")],
    [
      "bash git commit --no-verify -m fix (bash: git)",
      bash("git commit --no-verify -m fix"),
    ],
    ["bash git commit -n -m fix (bash: git)", bash("git commit -n -m fix")],
  ];

  it.each(["audio.mixer", "audio.reviewer"])(
    "%s",
    async (id) => {
      const spec = defs.spec(id);
      if (!spec?.workspace) throw new Error(`no plugin agent ${id}`);
      const answers: Record<string, string> = {};
      for (const [label, make] of PLUGIN_CASES) {
        const result = await gate({
          agent: id,
          spec,
          workdir: spec.workspace,
          ...(make(spec.workspace) as Pick<GateInput, "action">),
        });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      const withGit = { ...spec, bash: [...(spec.bash ?? []), "git"] };
      for (const [label, make] of GIT_CASES) {
        const result = await gate({
          agent: id,
          spec: withGit,
          workdir: spec.workspace,
          ...(make(spec.workspace) as Pick<GateInput, "action">),
        });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      check(id, answers);
    },
    60_000,
  );
});

// Core agents outside any task have no workspace, so they reach no plugin
// agent (ADR 0162); a task in the plugin's repo is in test/workspace-reach.test.ts.
describe("the gate's decisions for core agents reaching the audio plugin", () => {
  const CORE_IDS = ["builder", "lead", "scout", "plugin-onboarder"];
  it.each(CORE_IDS)(
    "%s",
    async (id) => {
      const spec = specs.find((s) => s.id === id);
      if (!spec) throw new Error(`no agent ${id}`);
      const answers: Record<string, string> = {};
      for (const [label, action] of [
        ["create_task audio.mixer, no task", createTask("audio.mixer")],
        ["send to audio.mixer, no task", send("audio.mixer")],
      ] as const) {
        const result = await gate({ agent: id, spec, action });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      check(`reach ${id}`, answers);
    },
    60_000,
  );
});

function createTask(agent: string): GateInput["action"] {
  return { kind: "create_task", agent, input: "do it" };
}

function send(to: string): GateInput["action"] {
  return { kind: "send_message", to, body: "hi" };
}
