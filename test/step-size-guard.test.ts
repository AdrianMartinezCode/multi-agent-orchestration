import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { GateResult } from "../src/core/domain/gate.ts";
import { systemClock } from "./clock.ts";
import { Harness, send, text } from "./harness.ts";
import { prolog, RULES_DIR } from "./prolog.ts";

// A deny whose detail carries a 1 MB trace, as a traced rule can.
const BIG: GateResult = {
  decision: "deny",
  rule: "deny_test/1",
  detail: {
    base: { decision: "deny", rule: "deny_test/1" },
    layer: "decide_rule",
    facts: ["agent(planner)"],
    rulesVersion: "v1",
    term: "send_message(planner, writer)",
    trace: "x".repeat(1024 * 1024),
  },
};

describe("a turn whose gate denies with a 1 MB trace stays small", () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness();
  });
  afterEach(() => h.cleanup());

  const get = async (path: string) => {
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "t",
      port: 7777,
      rulesDir: RULES_DIR,
      ...prolog(join(h.root, "agents")),
    });
    const res = await app.request(`http://127.0.0.1:7777${path}`, {
      headers: { authorization: "Bearer t" },
    });
    expect(res.status).toBe(200);
    return await res.text();
  };

  it("keeps the stored steps, the agent details and the turn steps small", async () => {
    const { runner } = h.setup(
      { planner: [[send("writer", "draft it")], [text("Done.")]] },
      {
        gate: (real) => async (input) =>
          input.action.kind === "send_message" ? BIG : real(input),
      },
    );
    const trigger = h.fromHuman("planner", "write a haiku");
    await runner.runOnce();

    const db = new Database(h.dbPath, { readonly: true });
    const rows = db
      .prepare("SELECT data_json FROM turn_steps WHERE message_id = ?")
      .all(trigger.id) as { data_json: string }[];
    db.close();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.data_json.length).toBeLessThan(4096);

    const details = await get("/api/agents/planner");
    expect(details.length).toBeLessThan(20 * 1024);
    const body = JSON.parse(details) as {
      turns: Record<string, unknown>[];
    };
    expect(body.turns.length).toBeGreaterThan(0);
    for (const turn of body.turns) expect(turn).not.toHaveProperty("steps");

    const steps = await get(`/api/agents/planner/turns/${trigger.id}/steps`);
    expect(steps.length).toBeLessThan(4096);
  });
});
