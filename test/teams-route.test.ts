// The page reads teams from GET /api/teams and each agent's team from
// /api/agents (ADR 0096, iteration 12 E4).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };

let root: string;
let store: SqliteStore;
let app: Hono;

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "teams-route-"));
  store = new SqliteStore(join(root, "agents.db"));
  const agentsDir = join(root, "agents");
  for (const id of ["lead", "scout", "loner"]) {
    write(
      join(agentsDir, id, "agent.md"),
      `---\nmodel: default\ncan_message: [lead, scout, loner]\n---\nPrompt.\n`,
    );
  }
  write(
    join(root, "teams", "dev", "team.md"),
    "---\nname: Software development\ndescription: Builds things\nlead: lead\nmembers: [scout]\n---\nRoute to scout first.\n",
  );
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string) => app.request(`${BASE}${path}`, { headers: auth });

describe("GET /api/teams", () => {
  it("lists each team with its lead first and no charter", async () => {
    const res = await get("/api/teams");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: "dev",
        name: "Software development",
        description: "Builds things",
        lead: "lead",
        members: ["lead", "scout"],
        workflows: [],
      },
    ]);
  });
});

describe("GET /api/agents with teams", () => {
  it("gives team and teamRole to members and nothing to the rest", async () => {
    const agents = (await (await get("/api/agents")).json()) as {
      id: string;
      team?: string;
      teamRole?: string;
    }[];
    const by = (id: string) => agents.find((a) => a.id === id);
    expect(by("lead")).toMatchObject({ team: "dev", teamRole: "lead" });
    expect(by("scout")).toMatchObject({ team: "dev", teamRole: "member" });
    expect(by("loner")).not.toHaveProperty("team");
    expect(by("loner")).not.toHaveProperty("teamRole");
  });
});
