import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/adapters/cli/main.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import {
  lockDatabase,
  lockPath,
  processAlive,
} from "../src/adapters/system/server-lock.ts";

let root: string;
let db: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "server-lock-"));
  db = join(root, "agents.db");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("lockDatabase", () => {
  it("writes the pid and removes the file on release", () => {
    const lock = lockDatabase(db, 1234, () => true);
    expect(readFileSync(lockPath(db), "utf8").trim()).toBe("1234");
    lock.release();
    expect(existsSync(lockPath(db))).toBe(false);
  });

  it("refuses while another running process holds it", () => {
    lockDatabase(db, 1234, () => true);
    expect(() => lockDatabase(db, 5678, () => true)).toThrow(
      /another server \(pid 1234\)/,
    );
    expect(readFileSync(lockPath(db), "utf8").trim()).toBe("1234");
  });

  it("takes over a file left by a process that is gone", () => {
    lockDatabase(db, 1234, () => true);
    const lock = lockDatabase(db, 5678, (pid) => pid !== 1234);
    expect(readFileSync(lockPath(db), "utf8").trim()).toBe("5678");
    lock.release();
  });

  it("release leaves a lock another process took over", () => {
    const stale = lockDatabase(db, 1234, () => true);
    lockDatabase(db, 5678, (pid) => pid !== 1234);
    stale.release();
    expect(readFileSync(lockPath(db), "utf8").trim()).toBe("5678");
  });

  it("processAlive knows this process", () => {
    expect(processAlive(process.pid)).toBe(true);
  });
});

describe("a second server on the same database", () => {
  async function runOnce() {
    const agents = join(root, "agents");
    mkdirSync(join(agents, "planner"), { recursive: true });
    writeFileSync(
      join(agents, "planner", "agent.md"),
      "---\nmodel: default\ncan_message: []\n---\nYou are planner.\n",
    );
    const err: string[] = [];
    const code = await main(["run", "--once", "--db", db, "--agents", agents], {
      out: () => {},
      err: (l) => err.push(l),
    });
    return { code, err };
  }

  it("exits without requeueing the turns the first one is running", async () => {
    const store = new SqliteStore(db);
    store.enqueue({
      thread: "t1",
      from: "human",
      to: "planner",
      kind: "tell",
      body: "hi",
      hops: 0,
    });
    const claimed = store.claimNext();
    store.close();
    // The first server: a running process that is not this one.
    writeFileSync(lockPath(db), `${process.ppid}\n`);

    const { code, err } = await runOnce();

    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/another server/);
    const after = new SqliteStore(db);
    expect(after.get(claimed?.id as string)?.status).toBe("claimed");
    after.close();
  });

  it("frees the lock when it ends", async () => {
    const { code } = await runOnce();
    expect(code).toBe(0);
    expect(existsSync(lockPath(db))).toBe(false);
  });
});
