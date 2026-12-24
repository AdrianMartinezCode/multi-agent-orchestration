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
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import {
  lockDatabase,
  lockPath,
  processAlive,
} from "../src/adapters/system/server-lock.ts";
import { main } from "../src/main/cli-main.ts";
import { run } from "../src/main/run.ts";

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

  it("serve that fails on the lock neither strips old steps nor marks the repair done", async () => {
    const seeded = openDatabase(db);
    seeded
      .prepare(
        "INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES ('m1', 0, 'tool_call', ?)",
      )
      .run(
        JSON.stringify({
          name: "Bash",
          args: {},
          decision: { decision: "deny", rule: "r1", detail: { trace: "t" } },
        }),
      );
    seeded.close();
    writeFileSync(lockPath(db), `${process.ppid}\n`);

    const err: string[] = [];
    const code = await main(
      [
        "serve",
        "--port",
        "17999",
        "--db",
        db,
        "--agents",
        join(root, "agents"),
      ],
      { out: () => {}, err: (l) => err.push(l) },
    );

    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/another server/);
    const after = openDatabase(db);
    const flag = after
      .prepare("SELECT value_json FROM settings WHERE key = 'steps-repair'")
      .get();
    const step = after
      .prepare("SELECT data_json FROM turn_steps WHERE message_id = 'm1'")
      .get() as { data_json: string };
    after.close();
    expect(flag).toBeUndefined();
    expect(JSON.parse(step.data_json).decision.detail).toBeDefined();
  });

  it("the server takes the lock, then repairs, then recovers", async () => {
    const store = new SqliteStore(db);
    const order: string[] = [];
    const recover = store.recover.bind(store);
    store.recover = () => {
      order.push("recover");
      return recover();
    };
    const agents = join(root, "agents");
    mkdirSync(join(agents, "planner"), { recursive: true });
    writeFileSync(
      join(agents, "planner", "agent.md"),
      "---\nmodel: default\ncan_message: []\n---\nYou are planner.\n",
    );
    await run(
      {
        store,
        db,
        agentsDir: agents,
        definitions: fsDefinitions(agents),
        out: () => {},
        repair: () => order.push(`repair, locked: ${existsSync(lockPath(db))}`),
      },
      { once: true },
    );
    store.close();
    expect(order).toEqual(["repair, locked: true", "recover"]);
  });

  it("frees the lock when it ends", async () => {
    const { code } = await runOnce();
    expect(code).toBe(0);
    expect(existsSync(lockPath(db))).toBe(false);
  });
});
