// Definitions and the gate over a core project plus plugin roots (ADR 0154,
// step E1b). A temp core project keeps the repo's own agents out of the way.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { prologDeps } from "../src/main/deps.ts";
import { engine, RULES_DIR } from "./prolog.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const DEFS = join(FIXTURE, ".agentbus");
const ROOT: PluginRoot = {
  definitionsDir: DEFS,
  repoDir: FIXTURE,
  serverRoot: repo,
};

const tmp = mkdtempSync(join(tmpdir(), "plugin-loading-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A core project with one tiny agent `base` and no teams; returns its agents dir. */
function coreProject(name: string): string {
  const agentsDir = join(tmp, name, "agents");
  mkdirSync(join(agentsDir, "base"), { recursive: true });
  writeFileSync(
    join(agentsDir, "base", "agent.md"),
    "---\nname: Base\ndescription: A tiny core agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nYou are base.\n",
  );
  return agentsDir;
}

describe("fsDefinitions with plugin roots", () => {
  const defs = fsDefinitions(coreProject("specs"), [ROOT]);

  it("lists the core agents and the plugin's agents by their folder names", () => {
    expect(
      defs
        .specs()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["base", "mixer", "reviewer"]);
  });

  it("finds a plugin agent with spec and hasAgent", () => {
    expect(defs.hasAgent("mixer")).toBe(true);
    expect(defs.hasAgent("base")).toBe(true);
    expect(defs.hasAgent("nobody")).toBe(false);
    expect(defs.spec("mixer")?.id).toBe("mixer");
    expect(defs.spec("base")?.id).toBe("base");
    expect(defs.spec("nobody")).toBeNull();
  });

  it("keeps a plugin agent's folder under the plugin", () => {
    expect(defs.spec("mixer")?.dir).toBe(join(DEFS, "agents", "mixer"));
  });

  it("resolves a plugin agent's workspace against the plugin's repoDir", () => {
    expect(defs.spec("mixer")?.workspace).toBe(resolve(FIXTURE));
    expect(defs.spec("base")?.workspace).not.toBe(resolve(FIXTURE));
  });

  it("gives a plugin agent the plugin's shared skill", () => {
    expect(defs.spec("mixer")?.skills).toEqual([
      expect.objectContaining({ name: "shared:eq", shared: true }),
    ]);
  });

  it("includes the plugin's teams", () => {
    const { teams, errors } = defs.teams();
    expect(errors).toEqual([]);
    expect(teams.map((t) => t.lead)).toEqual(["mixer"]);
    expect(teams[0]?.members).toContain("reviewer");
  });

  it("includes the plugin's workflows", () => {
    const { workflows } = defs.workflows();
    expect(workflows.map((w) => w.name)).toContain("change");
  });

  it("lists the loaded plugins and their errors with plugins()", () => {
    const { plugins, errors } = defs.plugins();
    expect(errors).toEqual([]);
    expect(plugins.map((p) => p.manifest.id)).toEqual(["audio"]);
    expect(plugins[0]?.root).toEqual(ROOT);
    expect(plugins[0]?.agentsDir).toBe(join(DEFS, "agents"));
  });
});

describe("fsDefinitions with no plugin roots", () => {
  it("gives the same specs as loadSpecs and no plugins", () => {
    const agentsDir = join(repo, "agents");
    const defs = fsDefinitions(agentsDir);
    expect(defs.specs().map((s) => s.id)).toEqual(
      loadSpecs(agentsDir).map((s) => s.id),
    );
    expect(defs.plugins()).toEqual({ plugins: [], errors: [] });
  });

  it("lists only the core agents of a temp project", () => {
    const defs = fsDefinitions(coreProject("plain"));
    expect(defs.specs().map((s) => s.id)).toEqual(["base"]);
    expect(defs.hasAgent("mixer")).toBe(false);
    expect(defs.plugins()).toEqual({ plugins: [], errors: [] });
  });
});

describe("the gate over plugin roots", () => {
  const agentsDir = coreProject("gate");
  const deps = prologDeps({
    engine,
    rulesDir: RULES_DIR,
    agentsDir,
    plugins: [ROOT],
  });

  it("knows a plugin agent and who it can reach", () => {
    expect(deps.reaches().mixer).toEqual(["reviewer"]);
  });

  it("decides a plugin agent's message by its can_message", async () => {
    // Callers hand the gate the acting agent's spec, as the runners do.
    const spec = fsDefinitions(agentsDir, [ROOT]).spec("mixer");
    expect(spec).not.toBeNull();
    const result = await deps.gate({
      agent: "mixer",
      ...(spec && { spec }),
      action: { kind: "send_message", to: "reviewer", body: "hi" },
    });
    expect(result).toEqual({ decision: "allow", rule: "can_message/2" });
  });
});
