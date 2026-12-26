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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type {
  PluginRoot,
  PluginRoots,
} from "../src/core/domain/plugin-root.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { golden } from "./features/golden.ts";
import { prolog } from "./prolog.ts";
import { AGENTS, casesFor, specs } from "./rules-golden-cases.ts";

// The gate reads every spec on each decision; reading the agents/ folder
// thousands of times takes minutes, so it is read once here and shared.
// The gate reads them with loadAllSpecs (core and plugins), which does not
// call the exported loadSpecs, so both are cached.
vi.mock("../src/adapters/definitions/agents.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/definitions/agents.ts")
    >();
  const cache = new Map<string, AgentSpec[]>();
  const cached = (key: string, read: () => AgentSpec[]): AgentSpec[] => {
    let specs = cache.get(key);
    if (!specs) {
      specs = read();
      cache.set(key, specs);
    }
    return specs;
  };
  return {
    ...real,
    loadSpecs: (root: string, memoryRoot?: string) =>
      cached(`specs\n${root}\n${memoryRoot ?? ""}`, () =>
        real.loadSpecs(root, memoryRoot),
      ),
    loadAllSpecs: (
      root: string,
      pluginRoots: PluginRoots,
      memoryRoot?: string,
    ) => {
      const roots =
        typeof pluginRoots === "function" ? pluginRoots() : pluginRoots;
      return cached(
        `all\n${root}\n${memoryRoot ?? ""}\n${JSON.stringify(roots)}`,
        () => real.loadAllSpecs(root, roots, memoryRoot),
      );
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

  // One agent is asked about 300 cases, about 15 s on a quiet machine and over
  // a minute on a busy one, so its cases go in tests of CHUNK each. Each chunk
  // compares its answers with its part of the agent's entry, and one more test
  // per agent compares the entry's case names with the cases asked, so a case
  // missing from or extra in the file fails whichever chunk runs alone.
  const CHUNK = 50;
  describe.each(specs.map((s) => [s.id, s] as const))("%s", (id, spec) => {
    const cases = casesFor(id);
    for (let from = 0; from < cases.length; from += CHUNK) {
      const chunk = cases.slice(from, from + CHUNK);
      it(`cases ${from + 1}-${from + chunk.length}`, async () => {
        const answers: Record<string, string> = {};
        try {
          for (const [label, make] of chunk) {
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
        } finally {
          grant = false;
        }
        check.part(id, answers);
      }, 60_000);
    }

    it("records exactly the cases asked", () => {
      check.names(
        id,
        cases.map(([label]) => label),
      );
    });
  });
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
    ["bash git log --output=x (bash: git)", bash("git log --output=x")],
    ["bash git -c a.b=x log (bash: git)", bash("git -c a.b=x log")],
    ["bash git log {-p,-1} (bash: git)", bash("git log {-p,-1}")],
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
// agent (ADR 0164); a task in the plugin's repo is in test/workspace-reach.test.ts.
describe("the gate's decisions for core agents reaching the audio plugin", () => {
  const CORE_IDS = ["builder", "lead", "scout", "onboarding-lead"];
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

// The onboarding lead delegates to its own team and asks before a task for a
// plugin agent, until a plugin is registered in its task; its task works in the
// plugin's repo, so the reach rule lets it see the plugin's agents. The fixture
// audio plugin's agents take no tasks, so a small plugin whose `x` takes tasks
// from anyone stands in (ADR 0165).
describe("the gate's decisions for the onboarding lead's delegation", () => {
  const ID = "onboarding-lead";
  const REPO = mkdtempSync(join(tmpdir(), "golden-onboarding-"));
  const DEFS = join(REPO, ".agentbus");
  mkdirSync(join(DEFS, "agents", "x"), { recursive: true });
  writeFileSync(
    join(DEFS, "plugin.md"),
    "---\nid: audio\nname: Audio\nversion: 0.1.0\nworkspaces: [.]\n---\nAudio agents.\n",
  );
  writeFileSync(
    join(DEFS, "agents", "x", "agent.md"),
    '---\nname: X\ndescription: Does x. Use to do x.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\naccepts_tasks_from: ["*"]\ncan_message: []\nbash: [ls]\n---\nYou are x.\n',
  );
  const plugin: PluginRoot = {
    definitionsDir: DEFS,
    repoDir: REPO,
    serverRoot: join(import.meta.dirname, ".."),
  };
  const { gate: pluginGate } = prolog(AGENTS, { plugins: [plugin] });
  afterAll(() => rmSync(REPO, { recursive: true, force: true }));

  const CASES: [string, string[]][] = [
    ["create_task audio.x", []],
    ["create_task audio.x, audio registered", ["audio"]],
  ];

  it("asks for a plugin agent until a plugin is registered, and lets advocate take a task", async () => {
    const spec = specs.find((s) => s.id === ID);
    if (!spec) throw new Error(`no agent ${ID}`);
    const answers: Record<string, string> = {};
    for (const [label, registeredPlugins] of CASES) {
      const result = await pluginGate({
        agent: ID,
        spec,
        action: createTask("audio.x"),
        task: { workspace: REPO, registeredPlugins },
      } as GateInput);
      answers[label] = `${result.decision} ${result.rule}`;
    }
    const advocate = await pluginGate({
      agent: ID,
      spec,
      action: createTask("advocate"),
      task: { workspace: REPO },
    } as GateInput);
    answers["create_task advocate"] = `${advocate.decision} ${advocate.rule}`;

    expect(answers["create_task audio.x"]).toMatch(/^ask /);
    expect(answers["create_task audio.x, audio registered"]).toMatch(/^allow /);
    expect(answers["create_task advocate"]).toMatch(/^allow /);
    check(`delegation ${ID}`, answers);
  }, 60_000);
});

function createTask(agent: string): GateInput["action"] {
  return { kind: "create_task", agent, input: "do it" };
}

function send(to: string): GateInput["action"] {
  return { kind: "send_message", to, body: "hi" };
}
