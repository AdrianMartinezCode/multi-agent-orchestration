// The registry feeds the stack (ADR 0154, epic E2): the loadable roots carry the
// registry's trusted hash, are read on every load, and a plugin's events.json is
// registered only while its code is trusted and current.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  loadAllAgents,
  loadAllSpecs,
} from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import {
  addPluginSources,
  loadSources,
} from "../src/adapters/definitions/sources.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { splitEventName } from "../src/core/domain/sources.ts";
import { DiskPluginSource } from "../src/features/plugins/adapters/disk-source.ts";
import { FilePluginRegistry } from "../src/features/plugins/adapters/file-registry.ts";
import type { PluginsDeps } from "../src/features/plugins/app/deps.ts";
import { disable } from "../src/features/plugins/app/enable.ts";
import { register } from "../src/features/plugins/app/register.ts";
import { loadableRoots } from "../src/features/plugins/app/roots.ts";
import { trust, untrust } from "../src/features/plugins/app/trust.ts";
import { unregister } from "../src/features/plugins/app/unregister.ts";
import { type Stack, startStack } from "../src/main/stack.ts";
import { testClock } from "./clock.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";
import { RULES_DIR } from "./prolog.ts";

let serverRoot: string;
let home: string;
let dropHome: () => void;
let deps: PluginsDeps;
let store: SqliteStore;
let stack: Stack | undefined;
const registryFile = () => join(serverRoot, "data", "plugins.json");

beforeEach(() => {
  serverRoot = mkdtempSync(join(tmpdir(), "plugins-wiring-"));
  mkdirSync(join(serverRoot, "agents", "base"), { recursive: true });
  writeFileSync(
    join(serverRoot, "agents", "base", "agent.md"),
    "---\nmodel: default\n---\nPrompt.\n",
  );
  ({ home, drop: dropHome } = tempHome());
  store = new SqliteStore(join(serverRoot, "data", "agents.db"));
  deps = {
    registry: new FilePluginRegistry(registryFile()),
    source: new DiskPluginSource({ home }),
    clock: testClock(() => Date.parse("2026-12-18T10:00:00Z")),
    serverRoot,
    coreAgents: () => [],
    tasks: { store },
  };
});
afterEach(async () => {
  await stack?.close();
  stack = undefined;
  store.close();
  dropHome();
  rmSync(serverRoot, { recursive: true, force: true });
});

const agentsDir = () => join(serverRoot, "agents");
const roots = () => loadableRoots(deps);
const ids = () => loadAllSpecs(agentsDir(), roots).map((s) => s.id);

/** A repo with an `agent.ts` for the mixer (so its code needs trust), registered. */
function registered(): string {
  const dir = pluginRepo(home, "audio-repo", { code: true });
  writeFileSync(
    join(dir, ".agentbus", "agents", "mixer", "agent.ts"),
    "export default { tools: [] };\n",
  );
  register(deps, { path: dir });
  return dir;
}

describe("the registry's trusted hash reaches the plugin loaders", () => {
  it("gives the roots the stored hash, and none while untrusted", () => {
    registered();
    expect(roots()[0]?.trustedHash).toBeUndefined();
    const { hash } = trust(deps, "audio");
    expect(roots()[0]?.trustedHash).toBe(hash);
  });

  it("untrusted: the code agent loads nothing, the markdown ones keep loading", () => {
    registered();
    expect(ids()).toContain("audio.reviewer");
    expect(ids()).not.toContain("audio.mixer");
  });

  it("trusted and current: the code loads from the hashed snapshot", async () => {
    registered();
    const { hash } = trust(deps, "audio");
    const mixer = loadAllAgents(agentsDir(), roots).find(
      (a) => a.id === "audio.mixer",
    );
    expect(mixer).toBeDefined();
    const loaded = await mixer?.loadWithCode();
    expect(loaded?.spec.id).toBe("audio.mixer");
    expect(
      existsSync(join(serverRoot, "data", "plugin-code", "audio", hash)),
    ).toBe(true);
  });

  it("stale (code edited after trust): the code agent is off again", () => {
    const dir = registered();
    trust(deps, "audio");
    expect(ids()).toContain("audio.mixer");
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "agent.ts"),
      "export default { tools: [], changed: true };\n",
    );
    expect(ids()).not.toContain("audio.mixer");
    expect(ids()).toContain("audio.reviewer");
  });

  it("a registry change changes what is loaded, with no restart", () => {
    const defs = fsDefinitions(agentsDir(), roots);
    expect(defs.hasAgent("audio.reviewer")).toBe(false);
    registered();
    expect(defs.hasAgent("audio.reviewer")).toBe(true);
    expect(defs.spec("audio.mixer")).toBeNull();
    trust(deps, "audio");
    expect(defs.spec("audio.mixer")).not.toBeNull();
    untrust(deps, "audio");
    expect(defs.spec("audio.mixer")).toBeNull();
    trust(deps, "audio");
    disable(deps, "audio");
    expect(defs.hasAgent("audio.reviewer")).toBe(false);
    unregister(deps, "audio", {});
    expect(defs.hasAgent("audio.mixer")).toBe(false);
  });
});

const EVENTS = JSON.stringify({
  schedules: { tick: { body: "go", every: "1h" } },
  webhooks: { ping: { secretEnv: "S" } },
});
const ENV = { S: "secret" };

/** Writes the mixer's events.json into the registered repo. */
function withEvents(dir: string): void {
  writeFileSync(
    join(dir, ".agentbus", "agents", "mixer", "events.json"),
    EVENTS,
  );
}

const none = () => loadSources(join(serverRoot, "no-events.json"), ENV);

describe("a plugin's events.json", () => {
  it("registers under <plugin>.<agent>.<name> when the plugin is trusted and current", () => {
    withEvents(registered());
    trust(deps, "audio");
    const sources = addPluginSources(none(), roots(), ENV);
    expect(sources.errors).toEqual([]);
    expect(sources.schedules.map((s) => s.name)).toEqual(["audio.mixer.tick"]);
    expect(sources.schedules[0]?.to).toBe("audio.mixer");
    expect([...sources.webhooks.keys()]).toEqual(["audio.mixer.ping"]);
    expect(sources.webhooks.get("audio.mixer.ping")?.to).toBe("audio.mixer");
  });

  it("registers none while the plugin is untrusted", () => {
    withEvents(registered());
    const sources = addPluginSources(none(), roots(), ENV);
    expect(sources.schedules).toEqual([]);
    expect(sources.webhooks.size).toBe(0);
    expect(sources.errors).toEqual([]);
  });

  it("registers none when the hash is stale, and an events.json edit makes it stale", () => {
    const dir = registered();
    withEvents(dir);
    trust(deps, "audio");
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "events.json"),
      JSON.stringify({ schedules: { evil: { body: "x", every: "1m" } } }),
    );
    const sources = addPluginSources(none(), roots(), ENV);
    expect(sources.schedules).toEqual([]);
    expect(sources.webhooks.size).toBe(0);
  });

  it("registers none for a disabled plugin, and leaves core's sources as they were", () => {
    withEvents(registered());
    trust(deps, "audio");
    disable(deps, "audio");
    const base = none();
    base.schedules.push({
      name: "base.tick",
      to: "base",
      body: "go",
      every: { n: 1, unit: "h" },
    });
    const sources = addPluginSources(base, roots(), ENV);
    expect(sources.schedules.map((s) => s.name)).toEqual(["base.tick"]);
  });

  it("splits an event name on the last dot, whatever dots the agent id has", () => {
    expect(splitEventName("audio.mixer.tick")).toEqual({
      agent: "audio.mixer",
      name: "tick",
    });
    expect(splitEventName("a.b.c.tick")).toEqual({
      agent: "a.b.c",
      name: "tick",
    });
    expect(splitEventName("base.tick")).toEqual({
      agent: "base",
      name: "tick",
    });
  });

  it("the stack fires a trusted plugin's schedule and none of an untrusted one", async () => {
    withEvents(registered());
    stack = await startStack({
      store,
      agentsDir: agentsDir(),
      rulesDir: RULES_DIR,
      pluginsFile: registryFile(),
      port: 0,
      models: () => {
        throw new Error("no model");
      },
      stallMinutes: 0,
      env: ENV,
    });
    const t0 = new Date("2026-12-18T10:00:00Z");
    const later = new Date("2026-12-18T13:00:00Z");
    expect(stack.fireSchedules(t0)).toBe(0);
    expect(stack.fireSchedules(later)).toBe(0);
    await stack.close();
    stack = undefined;

    trust(deps, "audio");
    stack = await startStack({
      store,
      agentsDir: agentsDir(),
      rulesDir: RULES_DIR,
      pluginsFile: registryFile(),
      port: 0,
      models: () => {
        throw new Error("no model");
      },
      stallMinutes: 0,
      env: ENV,
    });
    expect(stack.fireSchedules(t0)).toBe(0);
    expect(stack.fireSchedules(later)).toBe(1);
  });
});
