import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freePort } from "../src/adapters/in/http/start.ts";
import { ensureWorktree } from "../src/adapters/out/git/worktree.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import type { SweepPlan } from "../src/core/worktree/domain/model/sweep-plan.ts";
import { main } from "../src/main/cli-main.ts";
import { wireFeatures } from "../src/main/features.ts";
import { exited } from "./db-lock.ts";
import { RULES } from "./definitions.ts";
import { gitRepo } from "./git.ts";
import { enqueue } from "./support/messages.ts";

// `pnpm cli worktrees [--prune|--report]` and `serve --sweep-worktrees`
// (docs/plan/worktree-sweep/spec.md).

// The setup file has loaded the sweep already, without this file's mocks.
vi.hoisted(() => vi.resetModules());
wireFeatures();

/** Processes of other users the mocked scan could not inspect. */
const scan = vi.hoisted(() => ({ unread: 0 }));

// `main` runs in this process: its sweeps must not read the real `/proc`.
vi.mock("../src/adapters/out/git/sweep-in-use.ts", async (importActual) => ({
  ...(await importActual<
    typeof import("../src/adapters/out/git/sweep-in-use.ts")
  >()),
  readProcesses: async () => ({ processes: [], blind: [], ...scan }),
}));

let root: string;
let repo: string;
let agents: string;
let db: string;
let path: string | undefined;
const dir = () => join(root, "data", "worktrees");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "worktrees-cli-"));
  repo = gitRepo(join(root, "repo"));
  agents = join(root, "agents");
  mkdirSync(join(agents, "res"), { recursive: true });
  writeFileSync(
    join(agents, "res", "agent.md"),
    "---\nroute: claude-code\nworkspace: repo\nkind: instantiated\n---\nRead.\n",
  );
  db = join(root, "agents.db");
  for (const t of ["idle", "ahead", "busy", "dirty"]) {
    ensureWorktree("res", repo, dir(), t);
  }
  const wt = (t: string) => join(dir(), `res@${t}`);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" });
  writeFileSync(join(wt("ahead"), "b.txt"), "work\n");
  git(wt("ahead"), "add", ".");
  git(
    wt("ahead"),
    "-c",
    "user.email=t@t",
    "-c",
    "user.name=t",
    "commit",
    "-qm",
    "work",
  );
  writeFileSync(join(wt("dirty"), "a.txt"), "changed\n");
  const store = new SqliteDatabase(db);
  enqueue(store, {
    thread: "busy",
    from: "human",
    to: "res",
    kind: "tell",
    body: "q",
    hops: 0,
  });
  store.close();
  // The CLI runs the real `gh`, so a fake one goes first on PATH.
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\nif [ "$2" = "create" ]; then echo https://example.invalid/pull/1; elif [ "$1" = "pr" ]; then echo '[]'; else echo '{"isPrivate":true}'; fi\n`,
    { mode: 0o755 },
  );
  path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
});
afterEach(() => {
  scan.unread = 0;
  vi.useRealTimers();
  process.env.PATH = path;
  rmSync(root, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, "--db", db, "--agents", agents], {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err };
}

describe("worktrees", () => {
  const FOLDERS = ["res@ahead", "res@busy", "res@dirty", "res@idle"];
  const line = (folder: string) =>
    expect.stringMatching(new RegExp(`^${folder} {2}keep {2}\\S`));

  it("lists each item with its action and reason", async () => {
    const { code, out } = await cli("worktrees");
    expect(code).toBe(0);
    for (const folder of FOLDERS) expect(out).toContainEqual(line(folder));
  });

  const UNREAD = "processes of other users could not be inspected";

  it.each<[string, string[]]>([
    ["the plan", []],
    ["--prune", ["--prune"]],
  ])(
    "says with %s how many processes could not be inspected",
    async (_name, flags) => {
      scan.unread = 3;
      const { out } = await cli("worktrees", ...flags);
      expect(out).toContainEqual(expect.stringContaining(`3 ${UNREAD}`));
    },
  );

  it("says nothing of uninspected processes when there is none", async () => {
    const { out } = await cli("worktrees");
    expect(out.join("\n")).not.toContain(UNREAD);
  });

  it("counts each action in a totals line", async () => {
    const { out } = await cli("worktrees");
    const totals = out.find((l) => l.startsWith("totals:"));
    expect(totals).toBeDefined();
    for (const [action, n] of [
      ["remove", 0],
      ["open-pr", 0],
      ["push-pr", 0],
      ["wait", 0],
      ["keep", 4],
    ] as const) {
      expect(totals).toMatch(
        new RegExp(
          `(?<![\\w-])${action}[ :=]+${n}\\b|\\b${n} ${action}(?![\\w-])`,
        ),
      );
    }
  });

  it("prints the plan as one line of JSON with --json", async () => {
    const { code, out } = await cli("worktrees", "--json");
    expect(code).toBe(0);
    expect(out).toHaveLength(1);
    const plan = JSON.parse(out[0] as string) as SweepPlan;
    expect(plan.items.map((i) => i.folder).sort()).toEqual(FOLDERS);
    expect(plan.repos).toHaveLength(1);
    expect(plan.totals).toEqual({
      remove: 0,
      "open-pr": 0,
      "push-pr": 0,
      wait: 0,
      keep: 4,
    });
  });

  it("reads the worktrees folder given by --worktrees", async () => {
    const other = join(realpathSync(root), "other-trees");
    ensureWorktree("res", repo, other, "elsewhere");
    const { out } = await cli("worktrees", "--worktrees", other, "--json");
    const plan = JSON.parse(out[0] as string) as SweepPlan;
    expect(plan.items.find((i) => i.folder === "res@elsewhere")?.path).toBe(
      join(other, "res@elsewhere"),
    );
  });

  it("lists the plan without writing to the database", async () => {
    const state = () => ({
      bytes: readFileSync(db).toString("base64"),
      mtime: statSync(db).mtimeMs,
    });
    const before = state();
    const { out } = await cli("worktrees");
    expect(out).toContainEqual(expect.stringMatching(/^totals:/));
    expect(state()).toEqual(before);
  });

  it("fails on a database that does not exist, and does not create it", async () => {
    const missing = join(root, "missing.db");
    const code = await main(
      ["worktrees", "--db", missing, "--agents", agents],
      { out: () => {}, err: () => {} },
    );
    expect(code).toBe(1);
    expect(existsSync(missing)).toBe(false);
  });

  const DAY = 24 * 60 * 60 * 1000;
  const report = () => join(root, "worktree-sweeps.jsonl");
  const inRepo = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, stdio: "pipe", encoding: "utf8" });

  /** Gives the repo a remote holding its commit, and passes the grace periods. */
  function sweepable() {
    const origin = join(root, "origin.git");
    inRepo("clone", "-q", "--bare", repo, origin);
    inRepo("remote", "add", "origin", origin);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 30 * DAY });
    return origin;
  }

  it("prunes by one sweep: removes the idle worktree and opens a PR for unpushed work", async () => {
    const origin = sweepable();
    const { code, out } = await cli("worktrees", "--prune");
    expect(code).toBe(0);
    expect(out).toContainEqual(
      expect.stringMatching(/^res@idle {2}removed {2}\S/),
    );
    expect(out).toContainEqual(
      expect.stringMatching(/^res@ahead {2}pr-opened {2}\S/),
    );
    expect(out.find((l) => l.startsWith("res@ahead"))).toContain(
      "https://example.invalid/pull/1",
    );
    for (const t of ["busy", "dirty"]) {
      expect(out).toContainEqual(
        expect.stringMatching(new RegExp(`^res@${t} {2}kept {2}\\S`)),
      );
    }
    expect(out).toContain("totals: removed 1, pr-opened 1, kept 2, waiting 0");
    expect(existsSync(join(dir(), "res@idle"))).toBe(false);
    for (const t of ["ahead", "busy", "dirty"]) {
      expect(existsSync(join(dir(), `res@${t}`))).toBe(true);
    }
    const branches = inRepo("branch", "--list", "agent/*");
    expect(branches).not.toContain("agent/res@idle");
    expect(branches).toContain("agent/res@ahead");
    expect(
      execFileSync("git", ["branch", "--list", "agentbus/*"], {
        cwd: origin,
        encoding: "utf8",
      }),
    ).toContain("agentbus/");
  });

  it("records a --prune sweep beside the database, without writing the database", async () => {
    sweepable();
    const state = () => ({
      bytes: readFileSync(db).toString("base64"),
      mtime: statSync(db).mtimeMs,
    });
    const before = state();
    await cli("worktrees", "--prune");
    expect(existsSync(report())).toBe(true);
    expect(readFileSync(report(), "utf8")).toContain("res@idle");
    expect(state()).toEqual(before);
    expect(existsSync(`${db}.server.pid`)).toBe(false);
  });

  it("refuses --prune while another server holds the database lock", async () => {
    sweepable();
    writeFileSync(`${db}.server.pid`, `${process.ppid}\n`);
    const { code, err } = await cli("worktrees", "--prune");
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("another server");
    expect(existsSync(report())).toBe(false);
    for (const folder of FOLDERS) {
      expect(existsSync(join(dir(), folder))).toBe(true);
    }
    expect(readFileSync(`${db}.server.pid`, "utf8")).toBe(`${process.ppid}\n`);
  });

  it("prints the last sweep with --report, needing no database", async () => {
    rmSync(db);
    const entry = (
      sweep: string,
      folder: string,
      action: string,
      extra: object = {},
    ) =>
      JSON.stringify({
        sweep,
        at: sweep,
        repo,
        folder,
        action,
        reason: `why ${folder}`,
        ...extra,
      });
    const first = "2026-01-01T00:00:00.000Z";
    const last = "2026-01-02T00:00:00.000Z";
    const url = "https://example.invalid/pull/9";
    writeFileSync(
      report(),
      [
        entry(first, "res@old", "removed"),
        entry(last, "res@a", "removed"),
        entry(last, "res@b", "pr-opened", { pr: url }),
        entry(last, "res@c", "kept"),
        '{"sweep":"2026-01-03',
      ].join("\n"),
    );

    const { code, out } = await cli("worktrees", "--report");

    expect(code).toBe(0);
    expect(out).toEqual([
      `sweep ${last}`,
      "res@a  removed  why res@a",
      expect.stringMatching(/^res@b {2}pr-opened {2}why res@b/),
      "res@c  kept  why res@c",
      "totals: removed 1, pr-opened 1, kept 1, waiting 0",
    ]);
    expect(out[2]).toContain(url);
    expect(existsSync(db)).toBe(false);
  });

  it("says no sweep is recorded with --report and no report file", async () => {
    rmSync(db);
    const { code, out } = await cli("worktrees", "--report");
    expect(code).toBe(0);
    expect(out).toEqual(["no sweep recorded"]);
    expect(existsSync(db)).toBe(false);
  });

  it("rejects --prune with --report", async () => {
    sweepable();
    const { code, err } = await cli("worktrees", "--prune", "--report");
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("--report");
    expect(err.join("\n")).not.toContain("Unknown option");
    expect(existsSync(join(dir(), "res@idle"))).toBe(true);
    expect(existsSync(report())).toBe(false);
  });

  it("brings a pruned branch back with --restore", async () => {
    sweepable();
    await cli("worktrees", "--prune");
    expect(inRepo("branch", "--list", "agent/res@idle")).toBe("");
    const { code, out } = await cli("worktrees", "--restore", "agent/res@idle");
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("worktree add");
    expect(inRepo("branch", "--list", "agent/res@idle")).toContain(
      "agent/res@idle",
    );
  });

  it("fails --restore of a name nothing was saved by", async () => {
    const { code } = await cli("worktrees", "--restore", "agent/never");
    expect(code).toBe(1);
  });

  it.each(["--prune", "--report"])(
    "rejects --restore with %s",
    async (flag) => {
      sweepable();
      const args = ["worktrees", "--restore", "agent/res@idle", flag];
      const { code, err } = await cli(...args);
      expect(code).toBe(2);
      expect(err.join("\n")).toContain("--restore");
      expect(err.join("\n")).not.toContain("Unknown option");
      expect(existsSync(join(dir(), "res@idle"))).toBe(true);
      expect(existsSync(report())).toBe(false);
    },
  );

  // A commit the agent/ branch does not hold, so only HEAD shows the work.
  function commitOffBranch(thread: string, ...leave: string[]) {
    ensureWorktree("res", repo, dir(), thread);
    const wt = join(dir(), `res@${thread}`);
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: wt, stdio: "pipe" });
    git(...leave);
    writeFileSync(join(wt, "c.txt"), "work\n");
    git("add", ".");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "work");
    return wt;
  }

  it("lists and keeps a commit made on a detached HEAD", async () => {
    const wt = commitOffBranch("detached", "checkout", "--detach");
    expect((await cli("worktrees")).out).toContainEqual(line("res@detached"));
    sweepable();
    await cli("worktrees", "--prune");
    expect(existsSync(wt)).toBe(true);
  });

  it("says why a commit waits for a commit that is kept", async () => {
    // Commits made after the remote is cloned are on no remote.
    sweepable();
    const run = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        stdio: "pipe",
        encoding: "utf8",
      }).trim();
    const commitIn = (thread: string, text: string, from?: string) => {
      ensureWorktree("res", repo, dir(), thread);
      const wt = join(dir(), `res@${thread}`);
      if (from) run(wt, "reset", "-q", "--hard", from);
      writeFileSync(join(wt, `${thread}.txt`), text);
      run(wt, "add", ".");
      const who = ["-c", "user.email=t@t", "-c", "user.name=t"];
      run(wt, ...who, "commit", "-qm", "work");
      return run(wt, "rev-parse", "HEAD");
    };
    const inner = commitIn("inner", "work\n");
    // Built by concatenation, so this file holds no password. Not a host
    // reserved for examples, which the scan lets through.
    const url = "https://user:" + "hunter2@db.internal/x\n";
    const outer = commitIn("outer", url, inner);

    const { out } = await cli("worktrees", "--json");
    const plan = JSON.parse(out[0] as string) as SweepPlan;
    const item = (folder: string) =>
      plan.items.find((i) => i.folder === folder);
    const kept = item("res@outer");
    expect(kept?.action).toBe("keep");
    expect(item("res@inner")?.action).toBe("wait");
    expect(item("res@inner")?.reason).toContain(
      `held by ${outer.slice(0, 7)}, which is kept: ${kept?.tips[0]?.outcome.reason}`,
    );
    expect(item("res@inner")?.reason).not.toContain("goes first");
  });

  it("lists and keeps a commit made on a branch the worktree switched to", async () => {
    const wt = commitOffBranch("side", "switch", "-c", "side");
    expect((await cli("worktrees")).out).toContainEqual(line("res@side"));
    sweepable();
    await cli("worktrees", "--prune");
    expect(existsSync(wt)).toBe(true);
  });
});

describe("serve --sweep-worktrees", () => {
  let server: ChildProcess | undefined;
  let ended: Promise<unknown>;
  let output: string;

  // A database of its own, with no message queued, so the server runs no turn.
  const serverDb = () => join(root, "server", "agents.db");
  const report = () => join(root, "server", "worktree-sweeps.jsonl");

  afterEach(async () => {
    server?.kill("SIGTERM");
    await ended;
    server = undefined;
  });

  async function serve(...flags: string[]) {
    cpSync(RULES, join(root, "rules"), { recursive: true });
    mkdirSync(join(root, "server"));
    output = "";
    const child = spawn(
      process.execPath,
      [
        resolve("node_modules/tsx/dist/cli.mjs"),
        resolve("src/cli.ts"),
        "serve",
        ...flags,
        "--no-auth",
        ...["--port", String(await freePort()), "--db", serverDb()],
        ...["--agents", agents, "--memory", join(root, "memory")],
        ...["--worktrees", dir()],
      ],
      // PATH starts with the fake `gh`.
      {
        env: { ...process.env, INVOCATION_ID: "test" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    server = child;
    ended = exited(child);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on("data", (d) => {
        output += d;
      });
    }
    await vi.waitFor(
      () => {
        if (child.exitCode === null) expect(output).toContain("serving on");
      },
      { timeout: 20_000, interval: 50 },
    );
    expect(output).toContain("serving on");
  }

  it("sweeps when the server starts", async () => {
    await serve("--sweep-worktrees");
    await vi.waitFor(
      () => expect(readFileSync(report(), "utf8")).toContain("res@idle"),
      { timeout: 10_000, interval: 100 },
    );
  }, 40_000);

  it("never sweeps without the flag", async () => {
    await serve();
    await new Promise((r) => setTimeout(r, 2000));
    expect(existsSync(report())).toBe(false);
    expect(existsSync(join(dir(), "res@idle"))).toBe(true);
  }, 40_000);
});
