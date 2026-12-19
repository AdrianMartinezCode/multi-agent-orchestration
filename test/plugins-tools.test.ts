// The six plugin tools on /mcp/external and their CLI twins (ADR 0154, decision
// 12; epic E3): plugin_format, scaffold_plugin, validate_plugin, register_plugin,
// unregister_plugin, list_plugins. An `external:<name>` session calls them with no
// confirmation on the page; trust and untrust stay out of reach.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { main } from "../src/main/cli-main.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";
const SIX = [
  "plugin_format",
  "scaffold_plugin",
  "validate_plugin",
  "register_plugin",
  "unregister_plugin",
  "list_plugins",
];

let h: Harness;
let app: Hono;
let client: Client;
let home: string;
let dropHome: () => void;
let savedHome: string | undefined;
const registryFile = () => join(h.root, "data", "plugins.json");

beforeEach(async () => {
  h = new Harness();
  h.setup({ planner: [] });
  ({ home, drop: dropHome } = tempHome());
  savedHome = process.env.HOME;
  process.env.HOME = home;
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    pluginsFile: registryFile(),
    ...prolog(agentsDir),
  });
  client = new Client({ name: "desk", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp/external`), {
      requestInit: {
        headers: {
          authorization: `Bearer ${h.store.externals.add("desk").token}`,
        },
      },
      fetch: async (url, init) => app.request(String(url), init),
    }),
  );
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  dropHome();
  h.cleanup();
});

/** One tool call: the parsed result, or `{ error }` text when the tool refused. */
async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]?.text ?? "";
  // biome-ignore lint/suspicious/noExplicitAny: a test reads fields of tool results
  const out: any = res.isError ? { error: text } : JSON.parse(text);
  return out;
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [
      ...args,
      "--db",
      join(h.root, "data", "agents.db"),
      "--agents",
      join(h.root, "agents"),
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err, text: out.join("\n"), errText: err.join("\n") };
}

/** An empty git repo under the temp home. */
function emptyRepo(name = "fresh"): string {
  const dir = join(home, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

/** What a session does with `scaffold_plugin`'s answer: writes each file. */
function writeFiles(files: { path: string; content: string }[]): void {
  for (const f of files) {
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.content);
  }
}

describe("the six plugin tools", () => {
  it("are listed on /mcp/external with a description that says when to use them", async () => {
    const { tools } = await client.listTools();
    const mine = tools.filter((t) => SIX.includes(t.name));
    expect(mine.map((t) => t.name).sort()).toEqual([...SIX].sort());
    for (const t of mine) {
      expect(t.description ?? "").toMatch(/\bUse (it|this)\b/i);
    }
    expect(tools.map((t) => t.name).filter((n) => /trust/i.test(n))).toEqual(
      [],
    );
  });
});

describe("plugin_format and plugins format", () => {
  it("returns the layout, manifest fields, load errors, frontmatter limits and rule catalogue", async () => {
    const f = await call("plugin_format");
    expect(Object.keys(f).sort()).toEqual([
      "frontmatterLimits",
      "layout",
      "loadErrors",
      "manifest",
      "rules",
    ]);
    expect(JSON.stringify(f.layout)).toContain(".agentbus/plugin.md");
    expect(f.manifest.map((m: { field: string }) => m.field)).toEqual(
      expect.arrayContaining(["id", "name", "version", "workspaces"]),
    );
    expect(JSON.stringify(f.loadErrors)).toContain("devserver");
    expect(JSON.stringify(f.frontmatterLimits)).toContain("manages_tasks");
    expect(f.rules.edit_only.params).toEqual([
      { name: "name", type: "name" },
      { name: "paths", type: "paths" },
    ]);
    expect(f.rules.edit_except.params).toEqual([
      { name: "name", type: "name" },
      { name: "paths", type: "paths" },
    ]);
  });

  it("`plugins format --json` prints the same content as the tool", async () => {
    const r = await cli("plugins", "format", "--json");
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(JSON.parse(r.out[0] ?? "")).toEqual(await call("plugin_format"));
  });

  it("`plugins format` prints a readable text with the same sections", async () => {
    const r = await cli("plugins", "format");
    expect(r.code).toBe(0);
    expect(r.text).toContain(".agentbus/plugin.md");
    expect(r.text).toContain("edit_only");
  });
});

describe("scaffold_plugin and plugins scaffold", () => {
  it("the tool returns the files and writes nothing", async () => {
    const repo = emptyRepo();
    const before = readdirSync(repo, { recursive: true });
    const r = await call("scaffold_plugin", { repo, id: "audio" });
    expect(r.error).toBeUndefined();
    const paths: string[] = r.files.map((f: { path: string }) => f.path);
    expect(paths).toContain(join(repo, ".agentbus", "plugin.md"));
    expect(paths.every((p) => p.startsWith(join(repo, ".agentbus")))).toBe(
      true,
    );
    const manifest = r.files.find((f: { path: string }) =>
      f.path.endsWith("plugin.md"),
    );
    expect(manifest.content).toContain("id: audio");
    expect(readdirSync(repo, { recursive: true })).toEqual(before);
  });

  it("names one agent per entry of agents, the first as the team's lead", async () => {
    const repo = emptyRepo();
    const r = await call("scaffold_plugin", {
      repo,
      id: "audio",
      agents: ["mixer", "reviewer"],
    });
    const paths: string[] = r.files.map((f: { path: string }) => f.path);
    expect(paths).toContain(join(repo, ".agentbus/agents/mixer/agent.md"));
    expect(paths).toContain(join(repo, ".agentbus/agents/reviewer/SOUL.md"));
    expect(paths.some((p) => p.includes("/agents/assistant/"))).toBe(false);
    const team = r.files.find((f: { path: string }) =>
      f.path.endsWith("team.md"),
    );
    expect(team.content).toContain("lead: mixer");
    expect(team.content).toContain("members: [reviewer]");
  });

  it("says which files already exist, and refuses a bad id or agent name", async () => {
    const repo = emptyRepo();
    mkdirSync(join(repo, ".agentbus"));
    writeFileSync(join(repo, ".agentbus", "plugin.md"), "x");
    const r = await call("scaffold_plugin", { repo, id: "audio" });
    expect(r.existing).toEqual([join(repo, ".agentbus", "plugin.md")]);
    expect(
      (await call("scaffold_plugin", { repo, id: "Not Valid" })).error,
    ).toMatch(/id/);
    expect((await call("scaffold_plugin", { repo, id: "core" })).error).toMatch(
      /reserved|core/,
    );
    expect(
      (await call("scaffold_plugin", { repo, id: "audio", agents: ["a/b"] }))
        .error,
    ).toMatch(/agent/);
    expect(
      (await call("scaffold_plugin", { repo: "relative/dir", id: "audio" }))
        .error,
    ).toMatch(/absolute/);
  });

  it("what the tool returns, once written, validates and registers", async () => {
    const repo = emptyRepo();
    const { files } = await call("scaffold_plugin", {
      repo,
      id: "audio",
      agents: ["mixer", "reviewer"],
    });
    writeFiles(files);
    const v = await call("validate_plugin", { repo });
    expect(v).toMatchObject({
      id: "audio",
      errors: [],
      agents: ["audio.mixer", "audio.reviewer"],
    });
    const added = await call("register_plugin", { repo });
    expect(added.error).toBeUndefined();
    expect(added.plugin.id).toBe("audio");
  });

  it("`plugins scaffold <repo> --id <id>` writes the same files, and validates", async () => {
    const repo = emptyRepo();
    const viaTool = await call("scaffold_plugin", { repo, id: "audio" });
    const r = await cli("plugins", "scaffold", repo, "--id", "audio");
    expect(r.code).toBe(0);
    for (const f of viaTool.files) {
      expect(readFileSync(f.path, "utf8")).toBe(f.content);
    }
    expect((await cli("plugins", "validate", repo)).code).toBe(0);
  });

  it("the CLI refuses to overwrite a file, and needs --id", async () => {
    const repo = emptyRepo();
    mkdirSync(join(repo, ".agentbus"));
    writeFileSync(join(repo, ".agentbus", "plugin.md"), "keep");
    const r = await cli("plugins", "scaffold", repo, "--id", "audio");
    expect(r.code).toBe(1);
    expect(r.errText).toContain("plugin.md");
    expect(readFileSync(join(repo, ".agentbus", "plugin.md"), "utf8")).toBe(
      "keep",
    );
    expect((await cli("plugins", "scaffold", emptyRepo("b"))).code).toBe(2);
  });
});

describe("validate_plugin", () => {
  it("validates a repo path without registering, and a registered id", async () => {
    const repo = pluginRepo(home);
    const byRepo = await call("validate_plugin", { repo });
    expect(byRepo).toMatchObject({ id: "audio", path: repo, errors: [] });
    expect((await call("list_plugins")).plugins).toEqual([]);
    await call("register_plugin", { repo });
    const byId = await call("validate_plugin", { id: "audio" });
    expect(byId.agents).toEqual(["audio.mixer", "audio.reviewer"]);
  });

  it("names file and field of a load error", async () => {
    const repo = pluginRepo(home);
    writeFileSync(
      join(repo, ".agentbus", "agents", "mixer", "agent.md"),
      "---\nmodel: default\ncan_message: []\nmanages_tasks: true\n---\nYou mix.\n",
    );
    const v = await call("validate_plugin", { repo });
    expect(v.errors).toHaveLength(1);
    expect(v.errors[0]).toMatchObject({ field: "manages_tasks" });
    expect(v.errors[0].file).toContain("mixer/agent.md");
  });

  it("needs exactly one of repo and id", async () => {
    expect((await call("validate_plugin")).error).toMatch(/repo or id/);
    expect(
      (await call("validate_plugin", { repo: "/x", id: "y" })).error,
    ).toMatch(/repo or id/);
  });
});

describe("register_plugin", () => {
  it("registers untrusted, with no confirmation on the page", async () => {
    const repo = pluginRepo(home);
    const r = await call("register_plugin", { repo });
    expect(r.error).toBeUndefined();
    expect(r.plugin).toMatchObject({
      id: "audio",
      path: repo,
      enabled: true,
      trustedHash: "",
      workspaces: [repo],
    });
    expect(
      JSON.parse(readFileSync(registryFile(), "utf8")).plugins[0],
    ).toMatchObject({ id: "audio", trusted_hash: "" });
    expect(h.store.approvals.pending()).toEqual([]);
    expect(h.store.questions.pending()).toEqual([]);
    const listed = await call("list_plugins");
    expect(listed.plugins[0]).toMatchObject({ id: "audio", trust: "none" });
  });

  it("refuses a repo outside the home folder", async () => {
    const outside = mkdtempSync(join(tmpdir(), "plugins-outside-"));
    try {
      const repo = pluginRepo(outside);
      const r = await call("register_plugin", { repo });
      expect(r.error).toContain("outside the home folder");
      expect((await call("list_plugins")).plugins).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a git repo beside the home folder, and a symlink in home to outside", async () => {
    const beside = `${home}-evil`;
    const outside = mkdtempSync(join(tmpdir(), "plugins-outside-"));
    try {
      mkdirSync(join(beside, ".git"), { recursive: true });
      const r = await call("register_plugin", { repo: beside });
      expect(r.error).toContain("outside the home folder");
      mkdirSync(join(outside, ".git"));
      symlinkSync(outside, join(home, "link"));
      const l = await call("register_plugin", { repo: join(home, "link") });
      expect(l.error).toContain("outside the home folder");
      expect((await call("list_plugins")).plugins).toEqual([]);
    } finally {
      rmSync(beside, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a path that is not a git repo, and a relative path", async () => {
    const repo = pluginRepo(home);
    rmSync(join(repo, ".git"), { recursive: true });
    expect((await call("register_plugin", { repo })).error).toContain(
      "not a git repo",
    );
    expect(
      (await call("register_plugin", { repo: "audio-repo" })).error,
    ).toMatch(/absolute/);
    expect((await call("register_plugin", {})).error).toMatch(/repo/);
  });

  it("refuses a second repo with the same id", async () => {
    await call("register_plugin", { repo: pluginRepo(home) });
    const r = await call("register_plugin", {
      repo: pluginRepo(home, "other"),
    });
    expect(r.error).toContain("'audio' is already registered");
  });
});

describe("unregister_plugin and list_plugins", () => {
  function openTask(agent: string) {
    const t = h.store.tasks.create({
      id: "t_open",
      agent,
      requestedBy: "external:desk",
      input: "work",
    });
    h.store.tasks.setState("t_open", "working");
    h.store.enqueue({
      thread: t.thread,
      from: "external:desk",
      to: agent,
      kind: "task",
      body: "work",
      hops: 0,
    });
  }

  it("forgets a plugin with no open task", async () => {
    await call("register_plugin", { repo: pluginRepo(home) });
    expect(await call("unregister_plugin", { id: "audio" })).toMatchObject({
      id: "audio",
      cancelled: [],
    });
    expect((await call("list_plugins")).plugins).toEqual([]);
  });

  it("with an open task refuses and names it; force cancels it", async () => {
    await call("register_plugin", { repo: pluginRepo(home) });
    openTask("audio.mixer");
    const refused = await call("unregister_plugin", { id: "audio" });
    expect(refused.error).toContain("t_open");
    expect((await call("list_plugins")).plugins).toHaveLength(1);
    const forced = await call("unregister_plugin", {
      id: "audio",
      force: true,
    });
    expect(forced.cancelled).toEqual(["t_open"]);
    expect(h.store.tasks.get("t_open")?.state).toBe("canceled");
  });

  it("refuses an unknown id", async () => {
    expect((await call("unregister_plugin", { id: "nope" })).error).toContain(
      "no plugin 'nope'",
    );
  });

  it("list_plugins is the list `plugins --json` prints", async () => {
    await call("register_plugin", { repo: pluginRepo(home) });
    const r = await cli("plugins", "--json");
    expect(JSON.parse(r.out[0] ?? "")).toEqual(await call("list_plugins"));
  });
});

describe("a server with no plugin registry", () => {
  it("says so, except for the tools that need none", async () => {
    const agentsDir = join(h.root, "agents");
    const bare = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir,
      token: "page-token",
      port: 7777,
      ...prolog(agentsDir),
    });
    const c = new Client({ name: "desk", version: "0" });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp/external`), {
        requestInit: {
          headers: {
            authorization: `Bearer ${h.store.externals.add("bare").token}`,
          },
        },
        fetch: async (url, init) => bare.request(String(url), init),
      }),
    );
    const res = await c.callTool({ name: "list_plugins", arguments: {} });
    expect(res.isError).toBe(true);
    expect((res.content as { text: string }[])[0]?.text).toMatch(/registry/);
    const fmt = await c.callTool({ name: "plugin_format", arguments: {} });
    expect(fmt.isError).toBeFalsy();
  });
});
