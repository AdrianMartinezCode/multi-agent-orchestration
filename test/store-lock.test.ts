// A short write by another process makes ours wait, not fail (ADR 0187).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { holdWriteLock } from "./db-lock.ts";
import { pendingApproval, waitingTask } from "./waits.ts";

let root: string;
let db: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "store-lock-"));
  db = join(root, "agents.db");
  store = new SqliteStore(db);
  waitingTask(store, "t_1", "external:term");
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe("a transaction that reads before it writes, while another process writes", () => {
  it.each<[string, () => unknown]>([
    [
      "tasks.append",
      () =>
        store.tasks.append("t_1", "run.started", {
          messageId: "m",
          agent: "a",
        }),
    ],
    ["tasks.setState", () => store.tasks.setState("t_1", "completed")],
    ["approvals.request", () => pendingApproval(store, "t1")],
    [
      "store.transaction",
      () =>
        store.transaction(() => {
          store.tasks.get("t_1");
          store.enqueue({
            thread: "t1",
            from: "human",
            to: "a",
            kind: "tell",
            body: "x",
            hops: 0,
          });
        }),
    ],
  ])("%s waits for the lock", async (_name, write) => {
    const { released } = await holdWriteLock(db, 400);
    expect(write).not.toThrow();
    await released;
  });
});
