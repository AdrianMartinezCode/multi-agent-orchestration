// Definitions and the gate over a core project plus plugin roots (ADR 0154,
// step E1b). A temp core project keeps the repo's own agents out of the way.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { prologDeps } from "../src/main/deps.ts";
import { AGENTS } from "./definitions.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { fsProject } from "./support/agents.ts";
import { loadSpecs } from "./support/definitions.ts";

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

describe("the project repositories with plugin roots", () => {
  const defs = fsProject(coreProject("specs"), [ROOT]);

  it("lists the core agents bare and the plugin's agents as <plugin>.<name>", () => {
    expect(
      defs.agents
        .all()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["audio.mixer", "audio.reviewer", "base"]);
  });

  it("finds a plugin agent with spec and hasAgent", () => {
    expect(defs.agents.has("audio.mixer")).toBe(true);
    expect(defs.agents.has("base")).toBe(true);
    expect(defs.agents.has("nobody")).toBe(false);
    expect(defs.agents.find("audio.mixer")?.id).toBe("audio.mixer");
    expect(defs.agents.find("base")?.id).toBe("base");
    expect(defs.agents.find("nobody")).toBeNull();
  });

  it("keeps a plugin agent's folder under the plugin", () => {
    expect(defs.agents.find("audio.mixer")?.dir).toBe(
      join(DEFS, "agents", "mixer"),
    );
  });

  it("resolves a plugin agent's workspace against the plugin's repoDir", () => {
    expect(defs.agents.find("audio.mixer")?.workspace).toBe(resolve(FIXTURE));
    expect(defs.agents.find("base")?.workspace).not.toBe(resolve(FIXTURE));
  });

  it("gives a plugin agent the plugin's shared skill", () => {
    expect(defs.agents.find("audio.mixer")?.skills).toEqual([
      expect.objectContaining({ name: "shared:audio.eq", shared: true }),
    ]);
  });

  it("includes the plugin's teams", () => {
    const { teams, errors } = defs.teams.all();
    expect(errors).toEqual([]);
    expect(teams.map((t) => t.lead)).toEqual(["audio.mixer"]);
    expect(teams[0]?.members).toContain("audio.reviewer");
  });

  it("lists the loaded plugins and their errors with plugins()", () => {
    const { plugins, errors } = defs.plugins.all();
    expect(errors).toEqual([]);
    expect(plugins.map((p) => p.manifest.id)).toEqual(["audio"]);
    expect(plugins[0]?.root).toEqual(ROOT);
    expect(plugins[0]?.agentsDir).toBe(join(DEFS, "agents"));
  });
});

describe("the project repositories with no plugin roots", () => {
  it("gives the same specs as loadSpecs and no plugins", () => {
    const agentsDir = AGENTS;
    expect(loadSpecs(agentsDir).length).toBeGreaterThan(0);
    const defs = fsProject(agentsDir);
    expect(defs.agents.all().map((s) => s.id)).toEqual(
      loadSpecs(agentsDir).map((s) => s.id),
    );
    expect(defs.plugins.all()).toEqual({ plugins: [], errors: [] });
  });

  it("lists only the core agents of a temp project", () => {
    const defs = fsProject(coreProject("plain"));
    expect(defs.agents.all().map((s) => s.id)).toEqual(["base"]);
    expect(defs.agents.has("mixer")).toBe(false);
    expect(defs.plugins.all()).toEqual({ plugins: [], errors: [] });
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
    expect(deps.reachReader.messages()["audio.mixer"]).toEqual([
      "audio.reviewer",
    ]);
  });

  it("decides a plugin agent's message by its can_message", async () => {
    // Callers hand the gate the acting agent's spec, as the runners do.
    const spec = fsProject(agentsDir, [ROOT]).agents.find("audio.mixer");
    expect(spec).not.toBeNull();
    const result = await deps.gate.decide({
      agent: "audio.mixer",
      ...(spec && { spec }),
      action: { kind: "send_message", to: "audio.reviewer", body: "hi" },
    });
    expect(result).toEqual({ decision: "allow", rule: "can_message/2" });
  });
});
