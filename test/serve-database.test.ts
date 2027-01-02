// A real `serve` process and its database (ADR 0187): a lock that passes does
// not end it, a loop that fails for good ends the process, not only the loop.

import { type ChildProcess, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freePort } from "../src/adapters/in/http/start.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { exited, holdWriteLock } from "./db-lock.ts";
import { RULES } from "./definitions.ts";
import { enqueue } from "./support/messages.ts";

let root: string;
let db: string;
let ran: string;
/** Turns end once this file exists. */
let go: string;
let server: ChildProcess;
let ended: Promise<number | string | null>;
let output: string;
let port: number;

/** A code agent that notes each run in a file and ends it when `go` exists. */
const BOT = (file: string, go: string) => `
import { appendFileSync, existsSync } from "node:fs";
export default {
  run: async (turn) => {
    appendFileSync(${JSON.stringify(file)}, turn.message.body + "\\n");
    while (!existsSync(${JSON.stringify(go)})) {
      await new Promise((r) => setTimeout(r, 20));
    }
    return "done";
  },
};
`;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "serve-database-"));
  db = join(root, "data", "agents.db");
  ran = join(root, "ran.txt");
  go = join(root, "go");
  mkdirSync(join(root, "agents", "bot"), { recursive: true });
  cpSync(RULES, join(root, "rules"), { recursive: true });
  writeFileSync(
    join(root, "agents", "bot", "agent.md"),
    "---\nrunner: code\n---\nA bot.\n",
  );
  writeFileSync(join(root, "agents", "bot", "agent.ts"), BOT(ran, go));
  port = await freePort();
  output = "";
  // INVOCATION_ID as under systemd: nothing may start a second server.
  server = spawn(
    process.execPath,
    [
      resolve("node_modules/tsx/dist/cli.mjs"),
      resolve("src/cli.ts"),
      "serve",
      "--no-auth",
      ...["--port", String(port), "--db", db],
      ...["--agents", join(root, "agents"), "--memory", join(root, "memory")],
      ...["--worktrees", join(root, "worktrees")],
    ],
    {
      env: { ...process.env, INVOCATION_ID: "test" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  ended = exited(server);
  for (const stream of [server.stdout, server.stderr]) {
    stream?.on("data", (d) => {
      output += d;
    });
  }
  await vi.waitFor(() => expect(output).toContain("serving on"), {
    timeout: 20_000,
    interval: 50,
  });
}, 30_000);

afterEach(async () => {
  writeFileSync(go, ""); // A turn a failed test left waiting.
  server.kill("SIGTERM");
  await ended;
  rmSync(root, { recursive: true, force: true });
});

/** Runs `fn` on a connection of our own, closed again at once. */
function withStore<T>(fn: (store: SqliteDatabase) => T): T {
  const store = new SqliteDatabase(db);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

const send = (body: string) =>
  withStore((s) =>
    enqueue(s, {
      thread: `t-${body}`,
      from: "human",
      to: "bot",
      kind: "tell",
      body,
      hops: 0,
    }),
  ).id;

const runs = () =>
  existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : [];

const api = (path: string) => fetch(`http://127.0.0.1:${port}${path}`);

describe("serve and its database", () => {
  it("ends with a non-zero code when the loop fails for good, with a stream open", async () => {
    const stream = await api("/api/events");
    expect(stream.status).toBe(200);
    const reading = stream.text().catch(() => "dropped");

    const other = new Database(db);
    other.exec("ALTER TABLE messages RENAME TO messages_gone");
    other.close();

    const code = await Promise.race([
      ended,
      new Promise((r) => setTimeout(() => r("still running"), 14_000)),
    ]);
    expect(code).toBe(1);
    expect(output).toContain("no such table: messages");
    await reading;
  }, 30_000);

  it("outlives a write lock longer than the busy timeout, runs no turn twice and goes on", async () => {
    const first = send("first");
    await vi.waitFor(() => expect(runs()).toEqual(["first"]), {
      timeout: 5000,
      interval: 20,
    });
    // Taken while the turn runs, so both the claim and the commit meet it.
    const { released } = await holdWriteLock(db, 13_000);
    writeFileSync(go, "");
    await released;

    const second = send("second");
    await vi.waitFor(
      () =>
        expect(withStore((s) => [s.get(first), s.get(second)])).toMatchObject([
          { status: "done", attempts: 1 },
          { status: "done", attempts: 1 },
        ]),
      { timeout: 15_000, interval: 200 },
    );
    expect(runs()).toEqual(["first", "second"]);
    for (const what of ["queue poll", "commit turn"]) {
      expect(output).toContain(`${what}: SqliteError: database is locked`);
    }
    expect(server.exitCode).toBeNull();
    expect((await api("/api/agents")).status).toBe(200);
  }, 45_000);
});
