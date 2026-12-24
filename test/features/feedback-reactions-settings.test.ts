// The reactions setting, the reads table and their CLI (ADR 0172, step 2).
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_REACTION_SETTINGS } from "../../src/features/feedback/domain/values.ts";
import { main } from "../../src/main/cli-main.ts";
import { Harness } from "../harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** Writes the raw setting value, as a bad edit of the database would. */
function storeRaw(value: string) {
  const db = new Database(h.dbPath);
  db.prepare(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('feedback.reactions', ?, 'now') ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json",
  ).run(value);
  db.close();
}

describe("the reactions setting", () => {
  it("is off, 40 a day, haiku, when nothing is stored", () => {
    expect(h.store.reactionSettings.get()).toEqual({
      enabled: false,
      dailyCap: 40,
      model: "haiku",
    });
    expect(DEFAULT_REACTION_SETTINGS.enabled).toBe(false);
  });

  it.each([
    ["not json", "{nope"],
    ["not an object", "[1]"],
    ["a model that is not allowed", '{"enabled":true,"model":"opus"}'],
    ["a cap that is not a count", '{"enabled":true,"dailyCap":-3}'],
    ["a flag that is not a boolean", '{"enabled":"yes"}'],
  ])(
    "falls back to the default (off) when the stored value has %s",
    (_n, raw) => {
      storeRaw(raw);
      const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      try {
        expect(h.store.reactionSettings.get()).toEqual(
          DEFAULT_REACTION_SETTINGS,
        );
        expect(err).toHaveBeenCalledWith(
          expect.stringContaining("feedback: reaction_error: settings"),
        );
      } finally {
        err.mockRestore();
      }
    },
  );

  it("keeps what was put, and refuses an invalid value", () => {
    h.store.reactionSettings.put({
      enabled: true,
      dailyCap: 7,
      model: "sonnet",
    });
    expect(h.store.reactionSettings.get()).toEqual({
      enabled: true,
      dailyCap: 7,
      model: "sonnet",
    });
    expect(() =>
      h.store.reactionSettings.put({
        enabled: true,
        dailyCap: 7,
        model: "gpt" as "haiku",
      }),
    ).toThrow(/model/);
  });
});

describe("reaction reads", () => {
  const key = "7f1c2d3e-0000-4000-8000-000000000001:u1";

  it("claims a key once", () => {
    expect(h.store.reactionReads.claim(key, "sess", "t_00000001")).toBe(true);
    expect(h.store.reactionReads.claim(key, "sess", "t_00000001")).toBe(false);
    expect(h.store.reactionReads.claim(`${key}2`, "sess", null)).toBe(true);
  });

  it("finishes a row with the rating, the cost and the outcome", () => {
    h.store.reactionReads.claim(key, "sess", null);
    h.store.reactionReads.finish(key, {
      taskId: "t_00000002",
      rating: "good",
      costUsd: 0.0031,
      outcome: "rated",
    });
    const db = new Database(h.dbPath, { readonly: true });
    const row = db.prepare("SELECT * FROM reaction_reads").get();
    db.close();
    expect(row).toMatchObject({
      key,
      session: "sess",
      task_id: "t_00000002",
      rating: "good",
      cost_usd: 0.0031,
      outcome: "rated",
    });
  });

  it("counts the calls made on a UTC day, not the rows that made none", () => {
    const reads = h.store.reactionReads;
    const noon = "2026-12-24T12:00:00.000Z";
    reads.claim("s:a", "s", null, noon);
    reads.finish("s:a", { rating: "none", costUsd: 0.002, outcome: "none" });
    reads.claim("s:b", "s", null, "2026-12-24T23:59:59.000Z");
    reads.finish("s:b", { rating: null, costUsd: null, outcome: "error" });
    // A call that never finished (the server stopped) still counts.
    reads.claim("s:c", "s", null, "2026-12-24T00:00:00.000Z");
    // No candidate task: nothing was called.
    reads.claim("s:d", "s", null, noon);
    reads.finish("s:d", {
      rating: null,
      costUsd: null,
      outcome: "no_candidate",
    });
    // Another day.
    reads.claim("s:e", "s", null, "2026-12-23T23:59:59.000Z");
    reads.finish("s:e", { rating: "bad", costUsd: 0.002, outcome: "rated" });
    reads.claim("s:f", "s", null, "2026-12-25T00:00:00.000Z");
    expect(reads.callsToday("2026-12-24")).toBe(3);
    expect(reads.callsToday("2026-12-23")).toBe(1);
    expect(reads.callsToday("2026-12-22")).toBe(0);
  });
});

describe("pnpm cli feedback reactions", () => {
  async function run(...args: string[]) {
    const lines: string[] = [];
    const io = {
      out: (l: string) => lines.push(l),
      err: (l: string) => lines.push(`err: ${l}`),
    };
    const code = await main(
      [
        "feedback",
        ...args,
        "--db",
        h.dbPath,
        "--agents",
        join(h.root, "agents"),
      ],
      io,
    );
    return { code, text: lines.join("\n") };
  }

  it("shows the setting, off by default, and changes it", async () => {
    h.store.close();
    const status = await run("reactions", "status");
    expect(status.code).toBe(0);
    expect(status.text).toMatch(/reactions: off/);
    expect(status.text).toMatch(/model: haiku/);
    expect(status.text).toMatch(/daily cap: 40/);

    expect((await run("reactions", "on")).text).toMatch(/reactions: on/);
    expect((await run("reactions", "cap", "12")).text).toMatch(/daily cap: 12/);
    expect((await run("reactions", "model", "sonnet")).text).toMatch(
      /model: sonnet/,
    );
    expect((await run("reactions", "status")).text).toMatch(
      /reactions: on[\s\S]*model: sonnet[\s\S]*daily cap: 12/,
    );
    expect((await run("reactions", "off")).text).toMatch(/reactions: off/);
    const db = new Database(h.dbPath, { readonly: true });
    const row = db
      .prepare(
        "SELECT value_json FROM settings WHERE key = 'feedback.reactions'",
      )
      .get() as { value_json: string };
    db.close();
    expect(JSON.parse(row.value_json)).toEqual({
      enabled: false,
      dailyCap: 12,
      model: "sonnet",
    });
  });

  it("refuses a bad cap, a bad model and an unknown subcommand", async () => {
    h.store.close();
    for (const args of [
      ["reactions", "cap", "0"],
      ["reactions", "cap", "lots"],
      ["reactions", "cap"],
      ["reactions", "model", "opus"],
      ["reactions", "maybe"],
      ["reactions"],
    ]) {
      const out = await run(...args);
      expect(out.code, args.join(" ")).toBe(2);
    }
  });
});

describe("pnpm cli feedback confirm", () => {
  async function run(...args: string[]) {
    const lines: string[] = [];
    const io = {
      out: (l: string) => lines.push(l),
      err: (l: string) => lines.push(`err: ${l}`),
    };
    const code = await main(
      [
        "feedback",
        ...args,
        "--db",
        h.dbPath,
        "--agents",
        join(h.root, "agents"),
      ],
      io,
    );
    return { code, text: lines.join("\n") };
  }

  function finishedTask() {
    h.writeAgent("writer", []);
    const t = h.store.tasks.create({
      agent: "writer",
      requestedBy: "external:term",
      input: "Draft the intro.",
    });
    h.store.tasks.setState(t.id, "working");
    h.store.tasks.setState(t.id, "completed", { result: "The draft." });
    return t.id;
  }

  const reaction = (taskId: string) =>
    h.store.feedback.upsert({
      taskId,
      agent: "writer",
      givenBy: "external:term",
      source: "reaction",
      rating: "good",
      categories: [],
      comment: "keep the changelog short",
      quote: "fine, merged; next time keep the changelog short",
      status: "noted",
    });

  it("turns a reaction into the person's own rating, on the same row", async () => {
    const id = finishedTask();
    const fb = reaction(id);
    h.store.close();
    const out = await run("confirm", fb.id);
    expect(out.code, out.text).toBe(0);
    expect(out.text).toContain(fb.id);
    const db = new Database(h.dbPath, { readonly: true });
    const rows = db
      .prepare("SELECT id, source, rating, given_by FROM feedback")
      .all();
    db.close();
    expect(rows).toEqual([
      { id: fb.id, source: "user", rating: "good", given_by: "external:term" },
    ]);
  });

  it("says so when the row is not a reaction or does not exist", async () => {
    const id = finishedTask();
    const explicit = h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "external:term",
      source: "user",
      rating: "bad",
      categories: [],
      status: "noted",
    });
    h.store.close();
    const notReaction = await run("confirm", explicit.id);
    expect(notReaction.code).toBe(1);
    expect(notReaction.text).toMatch(/not a reaction/);
    const missing = await run("confirm", "fb_00000000");
    expect(missing.code).toBe(1);
    expect(missing.text).toMatch(/no feedback fb_00000000/);
    const none = await run("confirm");
    expect(none.code).toBe(2);
  });
});
