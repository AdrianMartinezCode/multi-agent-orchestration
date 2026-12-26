import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { fireDueSchedules, nextDue } from "../src/core/app/schedules.ts";
import type { Schedule } from "../src/core/domain/sources.ts";
import { systemClock } from "./clock.ts";

let root: string;
let store: SqliteStore;
let warnings: string[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "schedule-"));
  mkdirSync(join(root, "agents", "planner"), { recursive: true });
  writeFileSync(
    join(root, "agents", "planner", "agent.md"),
    "---\nmodel: default\n---\nP.\n",
  );
  store = new SqliteStore(join(root, "agents.db"));
  warnings = [];
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

// Local times, so the tests do not depend on the time zone.
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute);

const daily: Schedule = {
  name: "standup",
  to: "planner",
  body: "Plan today's work.",
  every: { n: 1, unit: "d" },
  at: { hour: 9, minute: 0 },
};
const hourly: Schedule = {
  name: "poll",
  to: "planner",
  body: "Check.",
  every: { n: 2, unit: "h" },
};

const fire = (schedules: Schedule[], now: Date) =>
  fireDueSchedules(
    {
      ids: systemIds,
      clock: systemClock,
      store,
      definitions: fsDefinitions(join(root, "agents")),
      warn: (l) => warnings.push(l),
    },
    schedules,
    now,
  );
const events = () =>
  store.log().flatMap((r) => (r.type === "message" ? [r.message] : []));

describe("nextDue", () => {
  it("adds the period for interval schedules", () => {
    expect(nextDue(hourly, at(1, 10, 30))).toEqual(at(1, 12, 30));
  });

  it("finds the next HH:MM after the last firing for day schedules", () => {
    expect(nextDue(daily, at(1, 8))).toEqual(at(1, 9));
    expect(nextDue(daily, at(1, 9))).toEqual(at(2, 9));
    expect(nextDue(daily, at(1, 15))).toEqual(at(2, 9));
    expect(nextDue({ ...daily, every: { n: 3, unit: "d" } }, at(1, 9))).toEqual(
      at(4, 9),
    );
  });

  it("fires at its local time again the day after the clocks change", () => {
    const before = process.env.TZ;
    process.env.TZ = "Europe/Madrid";
    try {
      const nightly = { ...daily, at: { hour: 2, minute: 30 } };
      const due = (last: string, n = 1) =>
        nextDue(
          { ...nightly, every: { n, unit: "d" } },
          new Date(last),
        ).toISOString();
      // 02:30 does not exist on 2027-03-28: it fires at 03:30 (01:30Z).
      expect(due("2027-03-27T01:30:01Z")).toBe("2027-03-28T01:30:00.000Z");
      expect(due("2027-03-28T01:30:01Z")).toBe("2027-03-29T00:30:00.000Z");
      // Passing over the missing hour does not shift the day it lands on.
      expect(due("2027-03-27T01:30:01Z", 2)).toBe("2027-03-29T00:30:00.000Z");
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe("fireDueSchedules", () => {
  it("starts the clock on first sight, then fires when due and not before", () => {
    expect(fire([daily], at(1, 8))).toBe(0); // first sight
    expect(fire([daily], at(1, 8, 59))).toBe(0);
    expect(fire([daily], at(1, 9))).toBe(1);
    expect(fire([daily], at(1, 9, 1))).toBe(0); // same slot
    expect(events()).toEqual([
      expect.objectContaining({
        from: "schedule:standup",
        to: "planner",
        kind: "tell",
        body: "Plan today's work.",
        hops: 0,
        thread: expect.stringMatching(/^t-/),
      }),
    ]);
  });

  it("fires a missed slot once after a restart, not once per slot", () => {
    fire([hourly], at(1, 8));
    store.close();
    store = new SqliteStore(join(root, "agents.db")); // stopped for a day
    expect(fire([hourly], at(2, 8))).toBe(1);
    expect(fire([hourly], at(2, 9))).toBe(0);
    expect(fire([hourly], at(2, 10))).toBe(1);
    expect(events()).toHaveLength(2);
  });

  it("each firing starts a new thread", () => {
    fire([hourly], at(1, 8));
    fire([hourly], at(1, 10));
    fire([hourly], at(1, 12));
    const [a, b] = events();
    expect(a?.thread).not.toBe(b?.thread);
  });

  it("skips a schedule for an unknown agent with a warning", () => {
    const ghost = { ...hourly, to: "ghost" };
    fire([ghost], at(1, 8));
    expect(fire([ghost], at(1, 10))).toBe(0);
    expect(warnings).toEqual(["schedule poll: unknown agent 'ghost', skipped"]);
    expect(fire([ghost], at(1, 11))).toBe(0);
    expect(warnings).toHaveLength(1);
  });
});
