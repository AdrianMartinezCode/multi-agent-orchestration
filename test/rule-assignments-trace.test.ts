// A gate trace shows an assigned rule as `<agent id>:<name>` with the source it
// was assigned in: the plugin.md or agent.md line of the `rules:` entry, never
// the generated agentbus-rules.pl (ADR 0154, decision 7, epic E4). One engine
// per file, the fixture plugin's own `rules:`, and the three ways to read a
// trace: explain, the gate's stored trace, and `pnpm cli gate`.
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gate as gateCommand } from "../src/adapters/in/cli/gate/gate.commands.ts";
import { loadAllSpecs } from "../src/adapters/out/definitions/agents.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import type { Trace } from "../src/core/gate/domain/model/gate-trace.ts";
import type { ExplainedActionPolicy } from "../src/core/gate/ports/out/explained-action.policy.ts";
import { ExplainActionUseCase } from "../src/core/gate/queries/explain-action/explain-action.use-case.ts";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { prologDeps } from "../src/main/deps.ts";
import { AGENTS } from "./definitions.ts";
import { engine, RULES_DIR } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const DEFS = join(FIXTURE, ".agentbus");
const MIXER_MD = join(DEFS, "agents", "mixer", "agent.md");
const root: PluginRoot = {
  definitionsDir: DEFS,
  repoDir: FIXTURE,
  serverRoot: ROOT,
};

/** The 1-based line of the first line of `file` that has `text`. */
function lineOf(file: string, text: string): number {
  const at = readFileSync(file, "utf8")
    .split("\n")
    .findIndex((l) => l.includes(text));
  if (at < 0) throw new Error(`${file} has no line with ${text}`);
  return at + 1;
}

const edit = (path: string) => `tool('Edit',edit('${path}','/work'))`;
const commit = (command: string) =>
  `tool('Bash',bash('${command}','${command}'))`;
const OUT = edit("/work/src/ui/x.ts");
const IN = edit("/work/src/audio/eq.ts");

const deps = prologDeps({
  engine,
  rulesDir: RULES_DIR,
  agentsDir: AGENTS,
  plugins: [root],
  traceMode: () => "all",
});
const { explainedPolicy: explainer } = deps;

// A copy of the fixture as plugin `studio` whose agents may run git: a commit
// is then the plugin-wide no_verify_skip's to deny. (Modules outlive a test on
// one engine, so the copy has an id of its own.)
const tmp = mkdtempSync(join(tmpdir(), "rule-assignments-trace-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const studioDir = join(tmp, "studio");
cpSync(FIXTURE, studioDir, { recursive: true });
const STUDIO_PLUGIN_MD = join(studioDir, ".agentbus", "plugin.md");
const studioFile = (...path: string[]) => join(studioDir, ".agentbus", ...path);
for (const [file, from, to] of [
  [STUDIO_PLUGIN_MD, "id: audio", "id: studio"],
  [
    studioFile("agents", "mixer", "agent.md"),
    "shared:audio.eq",
    "shared:studio.eq",
  ],
  [
    studioFile("agents", "mixer", "agent.md"),
    "bash: [ls, git status]",
    "bash: [git]",
  ],
  [
    studioFile("agents", "reviewer", "agent.md"),
    "bash: [ls, git status, git diff]",
    "bash: [git]",
  ],
] as const) {
  writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
}
const studioDeps = prologDeps({
  engine,
  rulesDir: RULES_DIR,
  agentsDir: AGENTS,
  plugins: [
    {
      definitionsDir: studioFile(),
      repoDir: studioDir,
      serverRoot: ROOT,
    },
  ],
});
const studioExplainer = studioDeps.explainedPolicy;

describe("explain: the trace of an assigned rule", () => {
  const r = explainer.explain({ agent: "audio.mixer", action: OUT });

  it("is denied as audio.mixer:own_area at the agent level", () => {
    expect(r).toMatchObject({ decision: "deny", rule: "audio.mixer:own_area" });
    expect(r.trace.steps[2]).toMatchObject({
      step: "agent",
      changed: true,
      out: { decision: "deny", rule: "audio.mixer:own_area" },
    });
  });

  it("names the agent.md line of the entry as the source of the step, with the plugin", () => {
    expect(r.trace.steps[2]?.clause).toMatchObject({
      file: MIXER_MD,
      line: lineOf(MIXER_MD, "edit_only"),
      origin: "agent:audio.mixer",
      plugin: "audio",
    });
  });

  it("names it in the candidates too, and never the generated file", () => {
    const level = r.trace.steps[2]?.level;
    expect(level?.chosen?.name).toBe("audio.mixer:own_area");
    expect(level?.chosen?.clause?.file).toBe(MIXER_MD);
    for (const c of level?.candidates ?? []) {
      expect(c.clause?.file, c.name).not.toMatch(/agentbus-rules/);
    }
    expect(JSON.stringify(r.trace)).not.toContain("agentbus-rules");
  });

  it("is allowed in the area", () => {
    expect(
      explainer.explain({ agent: "audio.mixer", action: IN }),
    ).toMatchObject({ decision: "allow" });
  });

  it("names plugin.md for a plugin-wide entry", () => {
    const skip = studioExplainer.explain({
      agent: "studio.reviewer",
      action: commit("git commit --no-verify -m x"),
    });
    expect(skip).toMatchObject({
      decision: "deny",
      rule: "studio.reviewer:no_verify_skip",
    });
    expect(skip.trace.steps[2]?.clause).toMatchObject({
      file: STUDIO_PLUGIN_MD,
      line: lineOf(STUDIO_PLUGIN_MD, "no_verify_skip"),
      origin: "agent:studio.reviewer",
      plugin: "studio",
    });
    expect(JSON.stringify(skip.trace)).not.toContain("agentbus-rules");
  });

  it("leaves a core agent's clause refs as repo paths with no plugin", () => {
    const core = explainer.explain({
      agent: "builder",
      action: "tool('Bash',bash('git status','git status'))",
    });
    expect(JSON.stringify(core.trace)).not.toContain('"plugin"');
    expect(core.trace.steps[0]?.clause?.file).toMatch(/^agentbus\/rules\//);
  });
});

describe("the gate's stored trace", () => {
  it("shows the same source", async () => {
    const spec = loadAllSpecs(AGENTS, [root]).find(
      (s) => s.id === "audio.mixer",
    );
    const input: GateInput = {
      agent: "audio.mixer",
      spec: spec as never,
      action: {
        kind: "tool",
        tool: "Edit",
        input: { file_path: "/work/src/ui/x.ts" },
      },
      workdir: "/work",
    };
    const result = await deps.gate.decide(input);
    expect(result).toMatchObject({
      decision: "deny",
      rule: "audio.mixer:own_area",
    });
    const trace = JSON.parse(result.detail?.trace ?? "null") as Trace;
    expect(trace.steps[2]?.clause).toMatchObject({
      file: MIXER_MD,
      line: lineOf(MIXER_MD, "edit_only"),
      plugin: "audio",
    });
    expect(JSON.stringify(trace)).not.toContain("agentbus-rules");
  });
});

describe("pnpm cli gate explain", () => {
  async function run(
    agent: string,
    term: string,
    use: ExplainedActionPolicy = explainer,
  ): Promise<string> {
    const out: string[] = [];
    await gateCommand(
      {
        out: (l: string) => out.push(l),
        explainAction: async () => new ExplainActionUseCase(use),
      } as never,
      ["explain", agent, term],
      { json: false, facts: [] },
    );
    return out.join("\n");
  }

  it("prints the assigned rule and the file and line it was assigned in", async () => {
    const out = await run("audio.mixer", OUT);
    expect(out).toMatch(/^deny audio\.mixer:own_area/);
    expect(out).toContain(`${MIXER_MD}:${lineOf(MIXER_MD, "edit_only")}`);
    expect(out).not.toContain("agentbus-rules");
  });

  it("prints plugin.md for the plugin-wide entry", async () => {
    const out = await run(
      "studio.reviewer",
      commit("git commit -n -m x"),
      studioExplainer,
    );
    expect(out).toMatch(/^deny studio\.reviewer:no_verify_skip/);
    expect(out).toContain(
      `${STUDIO_PLUGIN_MD}:${lineOf(STUDIO_PLUGIN_MD, "no_verify_skip")}`,
    );
  });
});
