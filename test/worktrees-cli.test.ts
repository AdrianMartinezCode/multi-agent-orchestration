import { execFileSync } from "node:child_process";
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
import { ensureWorktree } from "../src/adapters/claude/worktree.ts";
import { main } from "../src/adapters/cli/main.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { gitRepo } from "./git.ts";

// `pnpm cli worktrees [--prune]` (ADR 0051).

let root: string;
let repo: string;
let agents: string;
let db: string;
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
  const store = new SqliteStore(db);
  store.enqueue({
    thread: "busy",
    from: "human",
    to: "res",
    kind: "tell",
    body: "q",
    hops: 0,
  });
  store.close();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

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
  it("lists instance worktrees with their state", async () => {
    const { code, out } = await cli("worktrees");
    expect(code).toBe(0);
    expect(out).toEqual([
      "res@ahead  agent/res@ahead  idle, 1 ahead",
      "res@busy  agent/res@busy  1 pending, 0 ahead",
      "res@dirty  agent/res@dirty  idle, 0 ahead, uncommitted changes",
      "res@idle  agent/res@idle  idle, 0 ahead",
    ]);
  });

  it("prunes only idle, clean worktrees with nothing ahead, and their branches", async () => {
    const { code, out } = await cli("worktrees", "--prune");
    expect(code).toBe(0);
    expect(out).toContain("removed  res@idle  (agent/res@idle)");
    expect(out.filter((l) => l.startsWith("kept"))).toHaveLength(3);
    expect(existsSync(join(dir(), "res@idle"))).toBe(false);
    for (const t of ["ahead", "busy", "dirty"]) {
      expect(existsSync(join(dir(), `res@${t}`))).toBe(true);
    }
    const branches = execFileSync("git", ["branch", "--list", "agent/*"], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(branches).not.toContain("agent/res@idle");
    expect(branches).toContain("agent/res@ahead");
  });
});
