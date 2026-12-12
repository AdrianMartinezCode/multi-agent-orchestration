import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAgentSources,
  loadSources,
} from "../src/adapters/definitions/sources.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sources-"));
  path = join(dir, "events.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = (
  config: unknown,
  env: NodeJS.ProcessEnv = { CI_SECRET: "s3" },
) => {
  writeFileSync(path, JSON.stringify(config));
  return loadSources(path, env);
};

describe("loadSources", () => {
  it("is empty without a file", () => {
    expect(loadSources(join(dir, "none.json"))).toEqual({
      webhooks: new Map(),
      schedules: [],
      errors: [],
    });
  });

  it("loads webhooks with secrets from the environment and schedules", () => {
    const sources = load({
      webhooks: { ci: { to: "researcher", secretEnv: "CI_SECRET" } },
      schedules: {
        standup: { to: "planner", every: "1d", at: "09:30", body: "Plan." },
        poll: { to: "planner", every: "15m", body: "Check." },
      },
    });
    expect(sources.errors).toEqual([]);
    expect(sources.webhooks.get("ci")).toEqual({
      name: "ci",
      to: "researcher",
      secret: "s3",
    });
    expect(sources.schedules).toEqual([
      {
        name: "standup",
        to: "planner",
        body: "Plan.",
        every: { n: 1, unit: "d" },
        at: { hour: 9, minute: 30 },
      },
      {
        name: "poll",
        to: "planner",
        body: "Check.",
        every: { n: 15, unit: "m" },
      },
    ]);
  });

  it("skips bad entries with a reason and keeps the good ones", () => {
    const sources = load({
      webhooks: {
        nosecret: { to: "a", secretEnv: "MISSING" },
        "bad name": { to: "a", secretEnv: "CI_SECRET" },
        ok: { to: "a", secretEnv: "CI_SECRET" },
      },
      schedules: {
        hourlyAt: { to: "a", every: "1h", at: "09:00", body: "x" },
        weird: { to: "a", every: "0m", body: "x" },
        empty: { to: "a", every: "1d", body: " " },
        badAt: { to: "a", every: "1d", at: "25:00", body: "x" },
      },
    });
    expect([...sources.webhooks.keys()]).toEqual(["ok"]);
    expect(sources.schedules).toEqual([]);
    expect(sources.errors).toEqual([
      `${path}: webhooks.nosecret skipped: environment variable MISSING is not set`,
      `${path}: webhooks.bad name skipped: name must be letters, digits, _ or -`,
      `${path}: schedules.hourlyAt skipped: "at" is only for day schedules (every: Nd)`,
      `${path}: schedules.weird skipped: "every" must look like 15m, 2h or 1d`,
      `${path}: schedules.empty skipped: "body" must be a non-empty string`,
      `${path}: schedules.badAt skipped: "at" must be HH:MM`,
    ]);
  });

  it("reports a file that is not JSON", () => {
    writeFileSync(path, "{ nope");
    const sources = loadSources(path);
    expect(sources.errors).toHaveLength(1);
    expect(sources.errors[0]).toContain(path);
  });
});

describe("addAgentSources (ADR 0085)", () => {
  const agent = (id: string, events?: unknown, agentMd = true) => {
    const folder = join(dir, "agents", id);
    mkdirSync(folder, { recursive: true });
    if (agentMd)
      writeFileSync(join(folder, "agent.md"), "---\nmodel: m\n---\nHi.\n");
    if (events !== undefined) {
      writeFileSync(
        join(folder, "events.json"),
        typeof events === "string" ? events : JSON.stringify(events),
      );
    }
  };

  it("adds each agent's events, named <agent>.<name>, waking that agent", () => {
    agent("debugger", {
      webhooks: { ci: { secretEnv: "CI_SECRET" } },
      schedules: { morning: { every: "1d", at: "07:00", body: "Check CI." } },
    });
    agent("scout");
    const sources = addAgentSources(
      load({ webhooks: { ci: { to: "scout", secretEnv: "CI_SECRET" } } }),
      join(dir, "agents"),
      { CI_SECRET: "s3" },
    );
    expect(sources.errors).toEqual([]);
    expect([...sources.webhooks.values()]).toEqual([
      { name: "ci", to: "scout", secret: "s3" },
      { name: "debugger.ci", to: "debugger", secret: "s3" },
    ]);
    expect(sources.schedules).toEqual([
      {
        name: "debugger.morning",
        to: "debugger",
        body: "Check CI.",
        every: { n: 1, unit: "d" },
        at: { hour: 7, minute: 0 },
      },
    ]);
  });

  it("skips entries with a to or a bad name, bad files, and folders without agent.md", () => {
    agent("debugger", {
      webhooks: {
        ci: { to: "scout", secretEnv: "CI_SECRET" },
        "bad.name": { secretEnv: "CI_SECRET" },
      },
      schedules: { late: { every: "soon", body: "x" } },
    });
    agent("broken", "{ not json");
    agent("draft", { schedules: { x: { every: "1h", body: "x" } } }, false);
    const sources = addAgentSources(
      { webhooks: new Map(), schedules: [], errors: [] },
      join(dir, "agents"),
      { CI_SECRET: "s3" },
    );
    expect(sources.webhooks.size).toBe(0);
    expect(sources.schedules).toEqual([]);
    expect(sources.errors).toEqual([
      expect.stringMatching(/broken\/events.json: .*JSON/),
      expect.stringMatching(/webhooks\.ci skipped: "to" is not allowed/),
      expect.stringMatching(/webhooks\.bad\.name skipped: name must be/),
      expect.stringMatching(/schedules\.late skipped: "every" must look like/),
    ]);
  });
});
