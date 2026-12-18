// `pnpm cli plugins ...` (ADR 0154, epic E2): list, add, remove, enable and
// disable, trust and untrust, validate. Each runs `main` against a temp server
// root whose `data/plugins.json` sits next to the database, and a temp home
// (`$HOME`) that holds the repos.
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { main } from "../src/main/cli-main.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";

let root: string;
let home: string;
let dropHome: () => void;
let savedHome: string | undefined;
const registryFile = () => join(root, "data", "plugins.json");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plugins-cli-"));
  mkdirSync(join(root, "agents", "planner"), { recursive: true });
  writeFileSync(
    join(root, "agents", "planner", "agent.md"),
    "---\nmodel: default\ncan_message: []\n---\nYou plan.\n",
  );
  ({ home, drop: dropHome } = tempHome());
  savedHome = process.env.HOME;
  process.env.HOME = home;
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  dropHome();
  rmSync(root, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [
      ...args,
      "--db",
      join(root, "data", "agents.db"),
      "--agents",
      join(root, "agents"),
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err, text: out.join("\n"), errText: err.join("\n") };
}

type Listed = {
  plugins: {
    id: string;
    enabled: boolean;
    trust: string;
    broken: string | null;
    agents: string[];
    errors: { file: string; problem: string }[];
  }[];
};
const listed = async (): Promise<Listed["plugins"]> =>
  (JSON.parse((await cli("plugins", "--json")).out[0] ?? "") as Listed).plugins;

describe("plugins (list)", () => {
  it("prints none when nothing is registered", async () => {
    const r = await cli("plugins");
    expect(r.code).toBe(0);
    expect(r.out).toEqual(["plugins: none"]);
  });

  it("--json prints the same list as one line", async () => {
    const dir = pluginRepo(home);
    await cli("plugins", "add", dir);
    const r = await cli("plugins", "--json");
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    const [p] = (JSON.parse(r.out[0] ?? "") as Listed).plugins;
    expect(p).toMatchObject({
      id: "audio",
      enabled: true,
      trust: "none",
      broken: null,
      agents: ["audio.mixer", "audio.reviewer"],
    });
  });

  it("shows id, state, trust, path and agents", async () => {
    const dir = pluginRepo(home);
    await cli("plugins", "add", dir);
    const { text } = await cli("plugins");
    expect(text).toContain("audio");
    expect(text).toContain("enabled");
    expect(text).toContain("trust: none");
    expect(text).toContain(dir);
    expect(text).toContain("audio.mixer, audio.reviewer");
  });

  it("shows a moved repo as broken with its path", async () => {
    const dir = pluginRepo(home);
    await cli("plugins", "add", dir);
    rmSync(dir, { recursive: true, force: true });
    const { text } = await cli("plugins");
    expect(text).toContain("broken");
    expect(text).toContain(dir);
    const [p] = await listed();
    expect(p?.broken).toContain(dir);
    expect(p?.agents).toEqual([]);
  });
});

describe("plugins add", () => {
  it("registers the repo untrusted and writes data/plugins.json", async () => {
    const dir = pluginRepo(home);
    const r = await cli("plugins", "add", dir);
    expect(r.code).toBe(0);
    expect(r.text).toContain("added audio");
    const file = JSON.parse(readFileSync(registryFile(), "utf8"));
    expect(file.plugins).toHaveLength(1);
    expect(file.plugins[0]).toMatchObject({
      id: "audio",
      path: dir,
      enabled: true,
      trusted_hash: "",
      workspaces: [dir],
    });
  });

  it("--workspace narrows the allowed workspaces, repeated", async () => {
    const dir = pluginRepo(home);
    mkdirSync(join(dir, "dsp"));
    mkdirSync(join(dir, "ui"));
    const r = await cli(
      "plugins",
      "add",
      dir,
      "--workspace",
      "dsp",
      "--workspace",
      "ui",
    );
    expect(r.code).toBe(0);
    const file = JSON.parse(readFileSync(registryFile(), "utf8"));
    expect(file.plugins[0].workspaces).toEqual([
      join(dir, "dsp"),
      join(dir, "ui"),
    ]);
  });

  it("refuses a workspace outside the repo with the reason, exit 1", async () => {
    const dir = pluginRepo(home);
    const r = await cli("plugins", "add", dir, "--workspace", "../elsewhere");
    expect(r.code).toBe(1);
    expect(r.errText).toContain("outside the repo");
  });

  it("refuses a second repo with the same id", async () => {
    await cli("plugins", "add", pluginRepo(home));
    const r = await cli("plugins", "add", pluginRepo(home, "other"));
    expect(r.code).toBe(1);
    expect(r.errText).toContain("'audio' is already registered");
  });

  it("refuses a path with no .agentbus/plugin.md", async () => {
    const dir = join(home, "plain");
    mkdirSync(join(dir, ".git"), { recursive: true });
    const r = await cli("plugins", "add", dir);
    expect(r.code).toBe(1);
    expect(r.errText).toContain("plugin.md");
  });

  it("refuses a path that is not a git repo", async () => {
    const dir = pluginRepo(home);
    rmSync(join(dir, ".git"), { recursive: true });
    const r = await cli("plugins", "add", dir);
    expect(r.code).toBe(1);
    expect(r.errText).toContain("not a git repo");
  });

  it("refuses a repo outside the home folder, with no override flag", async () => {
    const outside = mkdtempSync(join(tmpdir(), "plugins-outside-"));
    try {
      const dir = pluginRepo(outside);
      const r = await cli("plugins", "add", dir);
      expect(r.code).toBe(1);
      expect(r.errText).toContain("outside the home folder");
      const forced = await cli("plugins", "add", dir, "--force");
      expect(forced.code).toBe(1);
      expect(forced.errText).toContain("outside the home folder");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("needs a repo argument", async () => {
    const r = await cli("plugins", "add");
    expect(r.code).toBe(2);
  });
});

describe("plugins remove", () => {
  /** An open task for `audio.mixer` and a subtask, in the CLI's database. */
  function openTasks() {
    const store = new SqliteStore(join(root, "data", "agents.db"));
    try {
      for (const [id, agent, parent] of [
        ["t_open", "audio.mixer", undefined],
        ["t_sub", "planner", "t_open"],
      ] as const) {
        const t = store.tasks.create({
          id,
          agent,
          requestedBy: parent ? "audio.mixer" : "external:desk",
          input: "work",
          ...(parent && {
            parentTaskId: parent,
            replyThread: `task:${parent}`,
          }),
        });
        store.tasks.setState(id, "working");
        store.enqueue({
          thread: t.thread,
          from: "external:desk",
          to: agent,
          kind: "task",
          body: "work",
          hops: 0,
        });
      }
    } finally {
      store.close();
    }
  }
  const stateOf = (id: string) => {
    const store = new SqliteStore(join(root, "data", "agents.db"));
    try {
      return store.tasks.get(id)?.state;
    } finally {
      store.close();
    }
  };

  it("forgets a plugin with no open task", async () => {
    await cli("plugins", "add", pluginRepo(home));
    const r = await cli("plugins", "remove", "audio");
    expect(r.code).toBe(0);
    expect(r.text).toContain("removed audio");
    expect(await listed()).toEqual([]);
  });

  it("with an open task exits 1 and lists the task; the plugin stays", async () => {
    await cli("plugins", "add", pluginRepo(home));
    openTasks();
    const r = await cli("plugins", "remove", "audio");
    expect(r.code).toBe(1);
    expect(r.errText).toContain("t_open");
    expect(await listed()).toHaveLength(1);
    expect(stateOf("t_open")).toBe("working");
  });

  it("--force cancels the task and its subtasks as plugin removed", async () => {
    await cli("plugins", "add", pluginRepo(home));
    openTasks();
    const r = await cli("plugins", "remove", "audio", "--force");
    expect(r.code).toBe(0);
    expect(r.text).toContain("t_open");
    expect(await listed()).toEqual([]);
    expect(stateOf("t_open")).toBe("canceled");
    expect(stateOf("t_sub")).toBe("canceled");
  });

  it("refuses an unknown id", async () => {
    const r = await cli("plugins", "remove", "nope");
    expect(r.code).toBe(1);
    expect(r.errText).toContain("no plugin 'nope'");
  });
});

describe("plugins enable and disable", () => {
  it("flips the flag and lists it", async () => {
    await cli("plugins", "add", pluginRepo(home));
    const off = await cli("plugins", "disable", "audio");
    expect(off.code).toBe(0);
    expect(off.text).toContain("disabled audio");
    expect((await listed())[0]?.enabled).toBe(false);
    const on = await cli("plugins", "enable", "audio");
    expect(on.code).toBe(0);
    expect(on.text).toContain("enabled audio");
    expect((await listed())[0]?.enabled).toBe(true);
  });

  it("refuses an unknown id", async () => {
    expect((await cli("plugins", "enable", "nope")).code).toBe(1);
    expect((await cli("plugins", "disable", "nope")).code).toBe(1);
  });
});

describe("plugins trust and untrust", () => {
  it("prints the pinned files and the hash, then stores the hash", async () => {
    const dir = pluginRepo(home, "audio-repo", { code: true });
    await cli("plugins", "add", dir);
    const r = await cli("plugins", "trust", "audio");
    expect(r.code).toBe(0);
    expect(r.text).toContain("  agents/mixer/agent.ts");
    const hash = /hash: ([0-9a-f]{64})/.exec(r.text)?.[1];
    expect(hash).toBeDefined();
    const file = JSON.parse(readFileSync(registryFile(), "utf8"));
    expect(file.plugins[0].trusted_hash).toBe(hash);
    expect((await listed())[0]?.trust).toBe("current");
  });

  it("goes stale when a pinned file changes, and untrust forgets the hash", async () => {
    const dir = pluginRepo(home, "audio-repo", { code: true });
    await cli("plugins", "add", dir);
    await cli("plugins", "trust", "audio");
    appendFileSync(
      join(dir, ".agentbus", "agents", "mixer", "agent.ts"),
      "export const y = 2;\n",
    );
    expect((await listed())[0]?.trust).toBe("stale");
    const r = await cli("plugins", "untrust", "audio");
    expect(r.code).toBe(0);
    expect(r.text).toContain("untrusted audio");
    expect(
      JSON.parse(readFileSync(registryFile(), "utf8")).plugins[0].trusted_hash,
    ).toBe("");
    expect((await listed())[0]?.trust).toBe("none");
  });

  it("refuses an unknown id", async () => {
    expect((await cli("plugins", "trust", "nope")).code).toBe(1);
    expect((await cli("plugins", "untrust", "nope")).code).toBe(1);
  });
});

describe("plugins validate", () => {
  it("validates a repo path without registering it", async () => {
    const dir = pluginRepo(home);
    const r = await cli("plugins", "validate", dir);
    expect(r.code).toBe(0);
    expect(r.text).toContain("audio");
    expect(r.text).toContain("audio.mixer");
    expect(await listed()).toEqual([]);
  });

  it("validates a registered id", async () => {
    await cli("plugins", "add", pluginRepo(home));
    const r = await cli("plugins", "validate", "audio");
    expect(r.code).toBe(0);
    expect(r.text).toContain("audio.reviewer");
  });

  it("--json prints the validation as one line", async () => {
    const dir = pluginRepo(home);
    const r = await cli("plugins", "validate", dir, "--json");
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    const v = JSON.parse(r.out[0] ?? "");
    expect(v).toMatchObject({ id: "audio", path: dir, errors: [] });
    expect(v.agents).toEqual(["audio.mixer", "audio.reviewer"]);
  });

  it("exits 1 and prints file and field of a load error", async () => {
    const dir = pluginRepo(home);
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "agent.md"),
      "---\nmodel: default\ncan_message: []\nmanages_tasks: true\n---\nYou mix.\n",
    );
    const r = await cli("plugins", "validate", dir);
    expect(r.code).toBe(1);
    expect(r.text).toContain("mixer/agent.md");
    expect(r.text).toContain("manages_tasks");
  });

  it("refuses a target that is neither a plugin nor a folder", async () => {
    const r = await cli("plugins", "validate", "nope");
    expect(r.code).toBe(1);
    expect(r.errText).toContain("nope");
  });
});

describe("plugins usage", () => {
  it("an unknown subcommand is a usage error, exit 2", async () => {
    const r = await cli("plugins", "frobnicate");
    expect(r.code).toBe(2);
  });

  it("--help shows the plugins usage", async () => {
    const r = await cli("plugins", "--help");
    expect(r.code).toBe(0);
    expect(r.text).toContain("plugins");
    expect(r.text).toContain("trust");
  });
});
