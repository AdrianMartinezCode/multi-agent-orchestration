// What the server shows of plugins (ADR 0154, epic E2): `GET /api/plugins`,
// read only; no HTTP route or agentbus tool trusts a plugin, so `trust` is
// reachable from the CLI alone; a registry write emits `plugins_changed`; and
// a sandbox's own data folder sees none of the main server's plugins.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadAgents } from "../src/adapters/out/definitions/agents.ts";
import { EventBus } from "../src/adapters/out/memory/event-bus.ts";
import { systemIds } from "../src/adapters/out/system/ids.ts";
import { agentToolSpecs } from "../src/core/engine/tool-call/bus-tools.ts";
import type { LiveEvent } from "../src/core/shared/live-event.ts";
import { watchRegistryFile } from "../src/features/plugins/adapters/in/timer/watch.ts";
import { FsPluginEntryRepository } from "../src/features/plugins/adapters/out/fs/fs-plugin-entry.repository.ts";
import { PublishingPluginEntryRepository } from "../src/features/plugins/adapters/out/fs/publishing-plugin-entry.repository.ts";
import { registry as featureRegistry } from "../src/features/registry.ts";
import { main } from "../src/main/cli-main.ts";
import { wireFeatures } from "../src/main/features.ts";
import { systemClock } from "./clock.ts";
import { AGENTS } from "./definitions.ts";
import { Harness } from "./harness.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";
import { prolog } from "./prolog.ts";
import { createApp } from "./support/app.ts";
import { addExternal } from "./support/externals.ts";

const TOKEN = "page-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };

let h: Harness;
let home: string;
let dropHome: () => void;
let savedHome: string | undefined;

beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [] });
  ({ home, drop: dropHome } = tempHome());
  savedHome = process.env.HOME;
  process.env.HOME = home;
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  dropHome();
  h.cleanup();
});

const dataFile = (...parts: string[]) => join(h.root, "data", ...parts);

function appWith(pluginsFile?: string, events?: EventBus): Hono {
  const agentsDir = join(h.root, "agents");
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...(events && { events }),
    ...(pluginsFile !== undefined && { pluginsFile }),
    ...prolog(agentsDir),
  });
}

/** Registers the audio fixture through the CLI, into `<root>/<dir>/plugins.json`. */
async function addAudio(dir: string): Promise<string> {
  const repo = pluginRepo(home);
  const code = await main(
    [
      "plugins",
      "add",
      repo,
      "--db",
      join(h.root, dir, "agents.db"),
      "--agents",
      join(h.root, "agents"),
    ],
    { out: () => {}, err: () => {} },
  );
  expect(code).toBe(0);
  return join(h.root, dir, "plugins.json");
}

describe("GET /api/plugins", () => {
  it("lists the registered plugins with trust, agents and errors", async () => {
    const file = await addAudio("data");
    const res = await appWith(file).request(`${BASE}/api/plugins`, {
      headers: auth,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { plugins: Record<string, unknown>[] };
    expect(body.plugins).toHaveLength(1);
    expect(body.plugins[0]).toMatchObject({
      id: "audio",
      enabled: true,
      trust: "none",
      broken: null,
      agents: ["audio.mixer", "audio.reviewer"],
      errors: [],
    });
  });

  it("is an empty list when the server has no registry", async () => {
    const res = await appWith().request(`${BASE}/api/plugins`, {
      headers: auth,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ plugins: [] });
  });

  it("needs the page token like the other API routes", async () => {
    const res = await appWith(dataFile("plugins.json")).request(
      `${BASE}/api/plugins`,
    );
    expect(res.status).toBe(401);
  });

  it("reflects a registry change on the next call, with no restart", async () => {
    const app = appWith(dataFile("plugins.json"));
    const get = async () =>
      (
        (await (
          await app.request(`${BASE}/api/plugins`, { headers: auth })
        ).json()) as {
          plugins: unknown[];
        }
      ).plugins;
    expect(await get()).toHaveLength(0);
    await addAudio("data");
    expect(await get()).toHaveLength(1);
  });

  it("answers 500 with the reason when the registry file is not valid", async () => {
    mkdirSync(dataFile(), { recursive: true });
    writeFileSync(dataFile("plugins.json"), "{ not json");
    const res = await appWith(dataFile("plugins.json")).request(
      `${BASE}/api/plugins`,
      { headers: auth },
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toContain(
      "not valid JSON",
    );
  });
});

describe("trust is reachable from the CLI alone", () => {
  it("the only plugin API route is GET /api/plugins (the page's /plugins routes only serve HTML); no route mentions trust", () => {
    const app = appWith(dataFile("plugins.json"));
    const mine = app.routes.filter((r) => /plugin|trust/i.test(r.path));
    expect(mine.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      "GET /api/plugins",
      "GET /plugins",
      "GET /plugins/:id",
    ]);
  });

  it("agent plugin tools are the six of ADR 0160, only for manages_plugins agents, and none is about trust", () => {
    wireFeatures();
    const external = featureRegistry.externalParts.flatMap((p) =>
      p.tools.map((t) => t.name),
    );
    const SIX = [
      "land_plugin",
      "list_plugins",
      "plugin_format",
      "register_plugin",
      "scaffold_plugin",
      "validate_plugin",
    ];
    const registryTools = [...featureRegistry.tools.keys()];
    expect(registryTools.length).toBeGreaterThan(20);
    for (const name of registryTools.filter((n) => /plugin/i.test(n))) {
      expect(SIX, name).toContain(name);
    }
    const agents = loadAgents(AGENTS);
    expect(agents.length).toBeGreaterThan(0);
    const names = [...registryTools];
    for (const agent of agents) {
      const spec = agent.load();
      const tools = agentToolSpecs(spec).map((t) => t.name);
      names.push(...tools);
      // Plugin tools only for an agent that has the field; none of core's has it yet.
      const hasField = (spec as { managesPlugins?: boolean }).managesPlugins;
      expect(tools.filter((n) => /plugin/i.test(n)).length > 0, spec.id).toBe(
        hasField === true,
      );
    }
    expect(names.filter((n) => /trust/i.test(n))).toEqual([]);
    // Outside sessions have the six plugin tools of ADR 0154 (E3), never trust.
    expect(external.filter((n) => /trust/i.test(n))).toEqual([]);
    expect(external.filter((n) => /plugin/i.test(n)).sort()).toEqual([
      "list_plugins",
      "plugin_format",
      "register_plugin",
      "scaffold_plugin",
      "unregister_plugin",
      "validate_plugin",
    ]);
  });

  it("tools/list on /mcp/external has the six plugin tools and no trust tool", async () => {
    const app = appWith(dataFile("plugins.json"));
    const token = addExternal(h.store.externals, "term").token;
    const res = await app.request(`${BASE}/mcp/external`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });
    const { result } = (await res.json()) as {
      result: { tools: { name: string }[] };
    };
    const names = result.tools.map((t) => t.name);
    expect(names).toContain("create_task");
    expect(names).toContain("register_plugin");
    expect(names.filter((n) => /trust/i.test(n))).toEqual([]);
  });

  it("only the plugins CLI imports the trust use case", () => {
    const root = join(import.meta.dirname, "..", "src");
    const files = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".ts"))
      .map((f) => join(root, f));
    const users = files
      .filter((f) => statSync(f).isFile())
      .filter((f) => /\.trustPlugin\b/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(users).toEqual([
      "features/plugins/adapters/in/cli/trust-plugin.cli.ts",
    ]);
  });
});

describe("plugins_changed", () => {
  const seen = (bus: EventBus) => {
    const events: LiveEvent[] = [];
    bus.subscribe((e) => events.push(e));
    return events;
  };

  it("a registry write emits it on the live events, a read does not", () => {
    const bus = new EventBus();
    const events = seen(bus);
    const reg = new PublishingPluginEntryRepository(
      new FsPluginEntryRepository(dataFile("plugins.json")),
      bus,
    );
    reg.read();
    expect(events).toEqual([]);
    reg.write([]);
    expect(events.map((e) => e.type)).toEqual(["plugins_changed"]);
  });

  it("is on the SSE stream of the page", async () => {
    const bus = new EventBus();
    const app = appWith(dataFile("plugins.json"), bus);
    const res = await app.request(`${BASE}/api/events`, { headers: auth });
    const reader = res.body?.getReader();
    bus.publish({ type: "plugins_changed" });
    let text = "";
    while (reader && !text.includes("event: plugins_changed")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
    }
    await reader?.cancel();
    expect(text).toContain("event: plugins_changed");
  });

  it("the server emits it when another process (the CLI) writes the registry", async () => {
    const bus = new EventBus();
    const events = seen(bus);
    let tick: () => void = () => {};
    const stop = watchRegistryFile(dataFile("plugins.json"), bus, {
      ...systemClock,
      every: (_ms, fn) => {
        tick = fn;
        return () => {};
      },
    });
    tick();
    expect(events).toEqual([]);
    const file = await addAudio("data");
    tick();
    expect(events.map((e) => e.type)).toEqual(["plugins_changed"]);
    tick();
    expect(events).toHaveLength(1);
    // A later change: a new modification time.
    const later = new Date(Date.now() + 5000);
    utimesSync(file, later, later);
    tick();
    expect(events).toHaveLength(2);
    stop();
  });
});

describe("sandboxes see no plugins of the main server", () => {
  it("a database in its own data folder reads its own plugins.json only", async () => {
    await addAudio("data");
    const sandbox = join(h.root, "data", "sandbox");
    mkdirSync(sandbox, { recursive: true });
    const out: string[] = [];
    const code = await main(
      [
        "plugins",
        "--json",
        "--db",
        join(sandbox, "agents.db"),
        "--agents",
        join(h.root, "agents"),
      ],
      { out: (l) => out.push(l), err: () => {} },
    );
    expect(code).toBe(0);
    expect(JSON.parse(out[0] ?? "")).toEqual({ plugins: [] });
    // And the main one still has its plugin.
    const main_ = await main(
      [
        "plugins",
        "--json",
        "--db",
        join(h.root, "data", "agents.db"),
        "--agents",
        join(h.root, "agents"),
      ],
      { out: (l) => out.push(l), err: () => {} },
    );
    expect(main_).toBe(0);
    expect(
      (JSON.parse(out[1] ?? "") as { plugins: unknown[] }).plugins,
    ).toHaveLength(1);
  });

  it("a stack started with no registry file (the sandbox scripts) shows none", async () => {
    await addAudio("data");
    const res = await appWith().request(`${BASE}/api/plugins`, {
      headers: auth,
    });
    expect(await res.json()).toEqual({ plugins: [] });
  });

  it("every sandbox script keeps its data in a folder of its own", () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      if (!name.startsWith("sandbox")) continue;
      const own = cmd.includes("data/sandbox") || /scripts\/sandbox-/.test(cmd);
      expect(own, `${name} must use data/sandbox* or a sandbox script`).toBe(
        true,
      );
      // Not the main database, whose folder holds data/plugins.json.
      expect(cmd).not.toMatch(/--db data\/agents\.db/);
    }
  });
});
