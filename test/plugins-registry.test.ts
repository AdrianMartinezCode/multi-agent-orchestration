// The plugin registry and its use cases (ADR 0154, epic E2 first step):
// register, unregister, enable, disable, trust, untrust, list, validate. The
// real file registry and disk source run on temp folders; `home` is a temp
// folder too, because the temp dir itself is outside the real home.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { DiskPluginSource } from "../src/features/plugins/adapters/disk-source.ts";
import { FilePluginRegistry } from "../src/features/plugins/adapters/file-registry.ts";
import type { PluginsDeps } from "../src/features/plugins/app/deps.ts";
import { disable, enable } from "../src/features/plugins/app/enable.ts";
import { list } from "../src/features/plugins/app/list.ts";
import { register } from "../src/features/plugins/app/register.ts";
import { loadableRoots } from "../src/features/plugins/app/roots.ts";
import { trust, untrust } from "../src/features/plugins/app/trust.ts";
import { unregister } from "../src/features/plugins/app/unregister.ts";
import { validate } from "../src/features/plugins/app/validate.ts";
import { PluginError } from "../src/features/plugins/domain/plugin.ts";
import { testClock } from "./clock.ts";
import { Harness } from "./harness.ts";

const FIXTURE = join(
  import.meta.dirname,
  "fixtures",
  "plugins",
  "audio",
  ".agentbus",
);

let h: Harness;
let home: string;
let deps: PluginsDeps;
const registryFile = () => join(h.root, "data", "plugins.json");

beforeEach(() => {
  h = new Harness();
  home = mkdtempSync(join(tmpdir(), "plugins-home-"));
  deps = {
    registry: new FilePluginRegistry(registryFile()),
    source: new DiskPluginSource({ home }),
    clock: testClock(() => Date.parse("2026-12-18T10:00:00Z")),
    serverRoot: h.root,
    coreAgents: () => [],
    tasks: { store: h.store },
  };
});
afterEach(() => {
  h.cleanup();
  rmSync(home, { recursive: true, force: true });
});

/** A git repo under `home` carrying the audio fixture, optionally with an agent.ts. */
function repo(name = "audio-repo", opts: { code?: boolean } = {}): string {
  const dir = join(home, name);
  mkdirSync(join(dir, ".git"), { recursive: true });
  cpSync(FIXTURE, join(dir, ".agentbus"), { recursive: true });
  if (opts.code) {
    const agent = join(dir, ".agentbus", "agents", "mixer");
    writeFileSync(join(agent, "agent.ts"), "export const x = 1;\n");
  }
  return dir;
}

const refusal = (fn: () => unknown): PluginError => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PluginError);
    return err as PluginError;
  }
  throw new Error("expected a refusal");
};

describe("register", () => {
  it("registers an untrusted plugin limited to its repo and writes data/plugins.json", () => {
    const dir = repo();
    const entry = register(deps, { path: dir });
    expect(entry).toEqual({
      id: "audio",
      path: dir,
      enabled: true,
      trustedHash: "",
      workspaces: [dir],
      addedAt: "2026-12-18T10:00:00.000Z",
    });
    const file = JSON.parse(readFileSync(registryFile(), "utf8"));
    expect(file.plugins).toEqual([
      {
        id: "audio",
        path: dir,
        enabled: true,
        trusted_hash: "",
        workspaces: [dir],
        added_at: "2026-12-18T10:00:00.000Z",
      },
    ]);
  });

  it("writes atomically: no temp file stays behind", () => {
    register(deps, { path: repo() });
    expect(readdirSync(join(h.root, "data"))).toEqual(["plugins.json"]);
  });

  it("refuses a path that is not a git repo", () => {
    const dir = repo();
    rmSync(join(dir, ".git"), { recursive: true });
    const err = refusal(() => register(deps, { path: dir }));
    expect(err.code).toBe("not_git_repo");
    expect(err.message).toContain(dir);
    expect(deps.registry.read()).toEqual([]);
  });

  it("refuses a repo outside the home folder, with no override", () => {
    const outside = mkdtempSync(join(tmpdir(), "plugins-outside-"));
    try {
      mkdirSync(join(outside, ".git"));
      cpSync(FIXTURE, join(outside, ".agentbus"), { recursive: true });
      const err = refusal(() => register(deps, { path: outside }));
      expect(err.code).toBe("outside_home");
      expect(deps.registry.read()).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a repo whose path climbs out of home with ..", () => {
    const outside = mkdtempSync(join(tmpdir(), "plugins-elsewhere-"));
    try {
      mkdirSync(join(outside, ".git"));
      const err = refusal(() =>
        register(deps, { path: join(home, "..", basename(outside)) }),
      );
      expect(err.code).toBe("outside_home");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a repo beside home whose path starts with the home path", () => {
    const beside = `${home}-evil`;
    mkdirSync(join(beside, ".git"), { recursive: true });
    try {
      const err = refusal(() => register(deps, { path: beside }));
      expect(err.code).toBe("outside_home");
      expect(deps.registry.read()).toEqual([]);
    } finally {
      rmSync(beside, { recursive: true, force: true });
    }
  });

  it("refuses a symlink in home that points outside it", () => {
    const outside = mkdtempSync(join(tmpdir(), "plugins-outside-"));
    try {
      mkdirSync(join(outside, ".git"));
      const link = join(home, "link");
      symlinkSync(outside, link);
      const err = refusal(() => register(deps, { path: link }));
      expect(err.code).toBe("outside_home");
      expect(deps.registry.read()).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a repo with no .agentbus/plugin.md, naming the file", () => {
    const dir = repo();
    rmSync(join(dir, ".agentbus", "plugin.md"));
    const err = refusal(() => register(deps, { path: dir }));
    expect(err.code).toBe("no_manifest");
    expect(err.message).toContain("plugin.md");
  });

  it("refuses a plugin.md that does not parse, naming file and field", () => {
    const dir = repo();
    writeFileSync(
      join(dir, ".agentbus", "plugin.md"),
      "---\nid: core\nname: x\nversion: 1\n---\nbody\n",
    );
    const err = refusal(() => register(deps, { path: dir }));
    expect(err.code).toBe("bad_manifest");
    expect(err.message).toContain('"id"');
  });

  it("refuses a second repo with the same plugin id", () => {
    register(deps, { path: repo("one") });
    const err = refusal(() => register(deps, { path: repo("two") }));
    expect(err.code).toBe("duplicate_id");
    expect(deps.registry.read()).toHaveLength(1);
  });

  it("refuses the same repo twice", () => {
    const dir = repo();
    register(deps, { path: dir });
    expect(refusal(() => register(deps, { path: dir })).code).toBe(
      "duplicate_id",
    );
  });

  it("limits workspaces to the repo: a folder outside is refused, one inside is kept", () => {
    const dir = repo();
    const err = refusal(() =>
      register(deps, { path: dir, workspaces: [join(home, "other")] }),
    );
    expect(err.code).toBe("bad_workspace");
    const entry = register(deps, { path: dir, workspaces: ["sub"] });
    expect(entry.workspaces).toEqual([join(dir, "sub")]);
  });
});

describe("enable and disable", () => {
  it("flip the flag and keep the rest", () => {
    register(deps, { path: repo() });
    expect(disable(deps, "audio").enabled).toBe(false);
    expect(deps.registry.read()[0]?.enabled).toBe(false);
    expect(enable(deps, "audio").enabled).toBe(true);
  });

  it("refuse an unknown id", () => {
    expect(refusal(() => enable(deps, "nope")).code).toBe("unknown_plugin");
    expect(refusal(() => disable(deps, "nope")).code).toBe("unknown_plugin");
  });
});

describe("trust and untrust", () => {
  it("trust returns the pinned files and the hash and stores the hash", () => {
    const dir = repo("audio-repo", { code: true });
    register(deps, { path: dir });
    const out = trust(deps, "audio");
    expect(out.id).toBe("audio");
    expect(out.files).toEqual(["agents/mixer/agent.ts"]);
    expect(out.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(deps.registry.read()[0]?.trustedHash).toBe(out.hash);
  });

  it("untrust clears the hash", () => {
    register(deps, { path: repo("audio-repo", { code: true }) });
    trust(deps, "audio");
    untrust(deps, "audio");
    expect(deps.registry.read()[0]?.trustedHash).toBe("");
  });

  it("refuse an unknown id", () => {
    expect(refusal(() => trust(deps, "nope")).code).toBe("unknown_plugin");
    expect(refusal(() => untrust(deps, "nope")).code).toBe("unknown_plugin");
  });

  it("refuses to trust a broken plugin", () => {
    const dir = repo();
    register(deps, { path: dir });
    rmSync(dir, { recursive: true });
    expect(refusal(() => trust(deps, "audio")).code).toBe("broken");
  });
});

describe("list", () => {
  it("reports none, current and stale trust", () => {
    const dir = repo("audio-repo", { code: true });
    register(deps, { path: dir });
    expect(list(deps)[0]).toMatchObject({ id: "audio", trust: "none" });
    trust(deps, "audio");
    expect(list(deps)[0]?.trust).toBe("current");
    // markdown and files outside .agentbus/ leave it current
    writeFileSync(join(dir, ".agentbus", "agents", "mixer", "SOUL.md"), "x\n");
    writeFileSync(join(dir, "README.md"), "x\n");
    expect(list(deps)[0]?.trust).toBe("current");
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "agent.ts"),
      "export const x = 2;\n",
    );
    expect(list(deps)[0]?.trust).toBe("stale");
  });

  it("shows the manifest, the agents and the registry fields", () => {
    const dir = repo();
    register(deps, { path: dir });
    const [view] = list(deps);
    expect(view).toMatchObject({
      id: "audio",
      path: dir,
      enabled: true,
      broken: null,
      workspaces: [dir],
      addedAt: "2026-12-18T10:00:00.000Z",
      errors: [],
    });
    expect(view?.agents).toEqual(["audio.mixer", "audio.reviewer"]);
  });

  it("shows a moved repo as broken with its path, and loads nothing", () => {
    const dir = repo();
    register(deps, { path: dir });
    renameSync(dir, `${dir}-moved`);
    const [view] = list(deps);
    expect(view?.broken).toContain(dir);
    expect(view?.path).toBe(dir);
    expect(view?.agents).toEqual([]);
    expect(loadableRoots(deps)).toEqual([]);
  });

  it("shows a repo that lost its plugin.md as broken", () => {
    const dir = repo();
    register(deps, { path: dir });
    rmSync(join(dir, ".agentbus", "plugin.md"));
    expect(list(deps)[0]?.broken).toContain("plugin.md");
    expect(loadableRoots(deps)).toEqual([]);
  });

  it("reports a load error of the plugin's agent", () => {
    const dir = repo();
    register(deps, { path: dir });
    writeFileSync(join(dir, ".agentbus", "agents", "mixer", "x.pl"), "a.\n");
    const [view] = list(deps);
    expect(view?.errors.map((e) => e.file)).toContain(
      join(dir, ".agentbus", "agents", "mixer", "x.pl"),
    );
  });
});

describe("loadableRoots", () => {
  it("gives the roots of enabled, intact plugins with their trusted hash", () => {
    const dir = repo("audio-repo", { code: true });
    register(deps, { path: dir });
    const { hash } = trust(deps, "audio");
    expect(loadableRoots(deps)).toEqual([
      {
        definitionsDir: join(dir, ".agentbus"),
        repoDir: dir,
        serverRoot: h.root,
        trustedHash: hash,
      },
    ]);
    disable(deps, "audio");
    expect(loadableRoots(deps)).toEqual([]);
  });

  it("omits trustedHash while untrusted", () => {
    register(deps, { path: repo() });
    expect(loadableRoots(deps)[0]).not.toHaveProperty("trustedHash");
  });
});

describe("validate", () => {
  it("accepts a repo path that is not registered, and registers nothing", () => {
    const dir = repo();
    const out = validate(deps, dir);
    expect(out).toMatchObject({ id: "audio", path: dir, errors: [] });
    expect(out.agents).toEqual(["audio.mixer", "audio.reviewer"]);
    expect(deps.registry.read()).toEqual([]);
  });

  it("accepts a registered id", () => {
    const dir = repo();
    register(deps, { path: dir });
    expect(validate(deps, "audio")).toMatchObject({
      id: "audio",
      path: dir,
      errors: [],
    });
  });

  it("names file and field of a manifest error", () => {
    const dir = repo();
    writeFileSync(
      join(dir, ".agentbus", "plugin.md"),
      "---\nid: core\nname: x\nversion: 1\n---\nbody\n",
    );
    const out = validate(deps, dir);
    expect(out.errors).toEqual([
      expect.objectContaining({
        file: join(dir, ".agentbus", "plugin.md"),
        field: "id",
      }),
    ]);
  });

  it("names the missing plugin.md", () => {
    const dir = repo();
    rmSync(join(dir, ".agentbus", "plugin.md"));
    const out = validate(deps, dir);
    expect(out.errors[0]?.file).toBe(join(dir, ".agentbus", "plugin.md"));
  });

  it("refuses a target that is neither a registered id nor an existing folder", () => {
    expect(refusal(() => validate(deps, "nope")).code).toBe("unknown_plugin");
    expect(refusal(() => validate(deps, join(home, "nowhere"))).code).toBe(
      "unknown_plugin",
    );
  });
});

describe("unregister", () => {
  /** An open task for `agent`, with a subtask under it for core's helper. */
  function openTask(id: string, agent: string, parent?: string) {
    const t = h.store.tasks.create({
      id,
      agent,
      requestedBy: parent ? "audio.mixer" : "external:desk",
      input: "work",
      ...(parent && { parentTaskId: parent, replyThread: `task:${parent}` }),
    });
    h.store.tasks.setState(id, "working");
    h.store.enqueue({
      thread: t.thread,
      from: "external:desk",
      to: agent,
      kind: "task",
      body: "work",
      hops: 0,
    });
  }

  it("removes a plugin with no open task", () => {
    register(deps, { path: repo() });
    expect(unregister(deps, "audio", {})).toEqual({
      id: "audio",
      cancelled: [],
    });
    expect(deps.registry.read()).toEqual([]);
  });

  it("refuses an unknown id", () => {
    expect(refusal(() => unregister(deps, "nope", {})).code).toBe(
      "unknown_plugin",
    );
  });

  it("refuses while an agent of the plugin has an open task, listing it", () => {
    register(deps, { path: repo() });
    openTask("t_open", "audio.mixer");
    h.store.tasks.create({
      id: "t_done",
      agent: "audio.reviewer",
      requestedBy: "external:desk",
      input: "old",
    });
    h.store.tasks.setState("t_done", "working");
    h.store.tasks.setState("t_done", "completed", { result: "ok" });
    const err = refusal(() => unregister(deps, "audio", {}));
    expect(err.code).toBe("open_tasks");
    expect(err.tasks).toEqual(["t_open"]);
    expect(err.message).toContain("t_open");
    expect(deps.registry.read()).toHaveLength(1);
    expect(h.store.tasks.get("t_open")?.state).toBe("working");
  });

  it("does not count a task of core's agent or of another plugin's look-alike id", () => {
    register(deps, { path: repo() });
    openTask("t_core", "planner");
    openTask("t_like", "audiobook.mixer");
    expect(unregister(deps, "audio", {}).cancelled).toEqual([]);
  });

  it("with force cancels the tasks and their subtasks with reason plugin removed", () => {
    register(deps, { path: repo() });
    openTask("t_open", "audio.mixer");
    openTask("t_sub", "researcher", "t_open");
    const out = unregister(deps, "audio", { force: true });
    expect(out).toEqual({ id: "audio", cancelled: ["t_open"] });
    expect(h.store.tasks.get("t_open")).toMatchObject({
      state: "canceled",
      error: "plugin removed",
    });
    expect(h.store.tasks.get("t_sub")).toMatchObject({
      state: "canceled",
      error: "plugin removed",
    });
    expect(
      h.store.threadMessages("task:t_open").map((m) => m.status),
    ).not.toContain("queued");
    expect(deps.registry.read()).toEqual([]);
  });

  it("with force announces the notice it queues for a core agent that asked", () => {
    register(deps, { path: repo() });
    h.store.tasks.create({
      id: "t_asked",
      agent: "audio.mixer",
      requestedBy: "planner",
      input: "work",
      replyThread: "chat",
    });
    h.store.tasks.setState("t_asked", "working");
    const events = new EventBus();
    const seen: LiveEvent[] = [];
    events.subscribe((e) => seen.push(e));
    unregister({ ...deps, tasks: { store: h.store, events } }, "audio", {
      force: true,
    });
    expect(
      seen.flatMap((e) =>
        e.type === "message_queued"
          ? [[e.message.thread, e.message.to, e.message.body]]
          : [],
      ),
    ).toEqual([
      ["chat", "planner", "Task t_asked (audio.mixer) was canceled."],
    ]);
  });

  it("leaves the repo on disk", () => {
    const dir = repo();
    register(deps, { path: dir });
    unregister(deps, "audio", {});
    expect(existsSync(join(dir, ".agentbus", "plugin.md"))).toBe(true);
  });
});

describe("the registry file", () => {
  it("reads on every call, so an edit applies at once", () => {
    register(deps, { path: repo() });
    writeFileSync(registryFile(), JSON.stringify({ plugins: [] }));
    expect(list(deps)).toEqual([]);
  });

  it("is empty when the file does not exist", () => {
    expect(deps.registry.read()).toEqual([]);
  });

  it("names the file when it is not valid JSON, and does not overwrite it", () => {
    mkdirSync(join(h.root, "data"), { recursive: true });
    writeFileSync(registryFile(), "{ not json");
    expect(() => deps.registry.read()).toThrow(registryFile());
    expect(() => register(deps, { path: repo() })).toThrow(registryFile());
    expect(readFileSync(registryFile(), "utf8")).toBe("{ not json");
  });
});
