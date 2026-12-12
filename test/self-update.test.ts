// The server updates itself (ADR 0091).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeWithin,
  type Exec,
  pullUpdate,
  RestartRequest,
  supervised,
} from "../src/adapters/system/self-update.ts";
import { Harness, text } from "./harness.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let dir: string;
let origin: string;
let server: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "self-update-"));
  origin = join(dir, "origin");
  server = join(dir, "server");
  execFileSync("git", ["init", "-q", "-b", "main", origin]);
  git(origin, "config", "user.email", "t@t");
  git(origin, "config", "user.name", "t");
  writeFileSync(join(origin, "a.txt"), "1\n");
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "one");
  execFileSync("git", ["clone", "-q", origin, server]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Real git, recorded pnpm. */
function exec(ran: string[]): Exec {
  return (cmd, args, cwd) => {
    if (cmd === "pnpm") {
      ran.push(`pnpm ${args.join(" ")}`);
      return "";
    }
    return execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
  };
}

function commit(file: string, message: string) {
  writeFileSync(join(origin, file), `${message}\n`);
  git(origin, "add", ".");
  git(origin, "commit", "-qm", message);
}

describe("pulling an update (ADR 0091)", () => {
  it("is up to date when main has nothing new", () => {
    expect(pullUpdate(server, exec([]))).toMatchObject({
      status: "up-to-date",
    });
  });

  it("fast-forwards, and installs and builds only what changed", () => {
    commit("a.txt", "two");
    const ran: string[] = [];
    const r = pullUpdate(server, exec(ran));
    expect(r).toMatchObject({ status: "pulled", steps: [] });
    expect(r.status === "pulled" && r.commits[0]).toMatch(/two$/);
    expect(ran).toEqual([]);
    commit("pnpm-lock.yaml", "lock");
    execFileSync("mkdir", ["-p", join(origin, "web")]);
    commit("web/x.ts", "page");
    expect(pullUpdate(server, exec(ran))).toMatchObject({
      steps: ["pnpm install --frozen-lockfile", "pnpm build:web"],
    });
    expect(git(server, "rev-parse", "HEAD")).toBe(
      git(origin, "rev-parse", "HEAD"),
    );
  });

  it("keeps agents' memory notes across the pull (ADR 0095)", () => {
    execFileSync("mkdir", ["-p", join(origin, "agents/gen/memory")]);
    commit("agents/gen/memory/MEMORY.md", "note one");
    pullUpdate(server, exec([]));
    writeFileSync(
      join(server, "agents/gen/memory/MEMORY.md"),
      "note one\nlocal\n",
    );
    commit("a.txt", "three");
    expect(pullUpdate(server, exec([]))).toMatchObject({ status: "pulled" });
    expect(
      readFileSync(join(server, "agents/gen/memory/MEMORY.md"), "utf8"),
    ).toBe("note one\nlocal\n");
  });

  it("refuses a checkout on another branch or with changes", () => {
    writeFileSync(join(server, "a.txt"), "local\n");
    expect(() => pullUpdate(server, exec([]))).toThrow(/uncommitted/);
    git(server, "checkout", "-q", "--", "a.txt");
    git(server, "switch", "-qc", "other");
    expect(() => pullUpdate(server, exec([]))).toThrow(/not 'main'/);
  });
});

describe("a restart request", () => {
  it("leaves the restart to systemd when it runs the server", () => {
    expect(supervised({ INVOCATION_ID: "abc" })).toBe(true);
    expect(supervised({})).toBe(false);
  });

  it("keeps the first reason until cleared", () => {
    const r = new RestartRequest();
    expect(r.pending).toBeNull();
    r.request("a");
    r.request("b");
    expect(r.pending).toBe("a");
    r.clear();
    expect(r.pending).toBeNull();
  });

  it("holds the dispatcher: no new turn starts, it stops as held", async () => {
    const h = new Harness();
    try {
      const { runner } = h.setup({ planner: [[text("ok")]] });
      h.fromHuman("planner", "hi");
      const res = await runner.runUntilIdle({ hold: () => true });
      expect(res).toEqual({ turns: 0, stopped: "held" });
      expect(await runner.runUntilIdle()).toMatchObject({ turns: 1 });
    } finally {
      h.cleanup();
    }
  });
});

describe("closeWithin (ADR 0109)", () => {
  it("resolves null when close finishes", async () => {
    expect(await closeWithin(async () => {}, 1000)).toBeNull();
  });

  it("gives up when close never finishes, so a restart still goes ahead", async () => {
    const never = () => new Promise<void>(() => {});
    expect(await closeWithin(never, 20)).toBe("did not close within 20 ms");
  });

  it("reports a close that throws", async () => {
    const fails = () => Promise.reject(new Error("boom"));
    expect(await closeWithin(fails, 1000)).toBe("close failed: Error: boom");
  });
});
