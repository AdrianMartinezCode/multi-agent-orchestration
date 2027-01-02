import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../src/adapters/out/system/ids.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";
import { createApp } from "./support/app.ts";
import { enqueue } from "./support/messages.ts";

const AUTH = { authorization: "Bearer t" };
let root: string;
let store: SqliteDatabase;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "db-route-"));
  store = new SqliteDatabase(join(root, "agents.db"));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: root,
    token: "t",
    port: 7777,
    ...prolog(root),
  });
  for (let i = 1; i <= 5; i++) {
    enqueue(store, {
      thread: "t1",
      from: "human",
      to: "planner",
      kind: "tell",
      body: `m${i}`,
      hops: 0,
    });
  }
  store.audit({
    agent: "planner",
    action: "send_message",
    args: { to: "writer" },
    decision: "deny",
    rule: "can_message/2",
  });
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, init: RequestInit = { headers: AUTH }) =>
  app.request(`http://127.0.0.1:7777${path}`, init);

describe("database API", () => {
  it("lists the readable tables with their row counts", async () => {
    const tables = (await (await get("/api/db")).json()) as {
      name: string;
      rows: number;
    }[];
    expect(tables.map((t) => t.name)).toEqual([
      "messages",
      "turns",
      "turn_steps",
      "audit",
      "sessions",
      "approvals",
      "schedules",
      "tasks",
      "task_events",
      "plans",
      "plan_revisions",
      "plan_steps",
      "feedback",
      "eval_runs",
      "eval_results",
      "eval_labels",
      "eval_findings",
      "eval_proposals",
      "workflow_shapes",
      "workflow_shape_versions",
      "workflow_default_switches",
      "workflow_runs",
      "workflow_run_graphs",
      "workflow_run_attempts",
      "skills",
      "skill_versions",
      "skill_texts",
      "skill_decisions",
      "skill_store_state",
    ]);
    expect(tables.find((t) => t.name === "messages")?.rows).toBe(5);
  });

  it("pages through a table newest first", async () => {
    const page1 = (await (await get("/api/db/messages?limit=2")).json()) as {
      rows: { body: string; _rowid: number }[];
      next: number | null;
    };
    expect(page1.rows.map((r) => r.body)).toEqual(["m5", "m4"]);
    const page2 = (await (
      await get(`/api/db/messages?limit=2&before=${page1.next}`)
    ).json()) as typeof page1;
    expect(page2.rows.map((r) => r.body)).toEqual(["m3", "m2"]);
    const page3 = (await (
      await get(`/api/db/messages?limit=2&before=${page2.next}`)
    ).json()) as typeof page1;
    expect(page3.rows.map((r) => r.body)).toEqual(["m1"]);
    expect(page3.next).toBeNull();
  });

  it("parses JSON columns", async () => {
    const page = (await (await get("/api/db/audit")).json()) as {
      rows: Record<string, unknown>[];
    };
    expect(page.rows[0]?.args_json).toEqual({ to: "writer" });
  });

  it("serves only allow-listed tables and never writes", async () => {
    for (const path of [
      "/api/db/sqlite_master",
      "/api/db/nope",
      "/api/db/messages;DROP",
    ]) {
      expect((await get(path)).status).toBe(404);
    }
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect(
        (await get("/api/db/messages", { method, headers: AUTH })).status,
      ).toBe(404);
    }
    expect((await get("/api/db/messages?limit=500")).status).toBe(400);
    expect((await get("/api/db/messages?before=x")).status).toBe(400);
    expect(store.logReader.read()).toHaveLength(6);
  });

  it("needs the token", async () => {
    expect((await get("/api/db", {})).status).toBe(401);
  });
});
