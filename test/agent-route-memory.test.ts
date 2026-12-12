import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { writeTopic } from "../src/features/memory/app/files.ts";
import { systemClock } from "./clock.ts";
import { prolog, RULES_DIR } from "./prolog.ts";

let root: string;
let agents: string;
let mem: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agent-route-memory-"));
  agents = join(root, "agents");
  mem = join(root, "mem");
  mkdirSync(join(agents, "coder"), { recursive: true });
  writeFileSync(
    join(agents, "coder", "agent.md"),
    "---\nmodel: default\ncan_message: []\n---\nYou are coder.\n",
  );
  store = new SqliteStore(join(root, "agents.db"));
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe("GET /api/agents/:id memory", () => {
  it("returns the memory view and renders role memory from memoryRoot", async () => {
    writeTopic(join(mem, "coder", "role"), {
      name: "testing",
      description: "How tests run",
      always: false,
      modified: null,
      notes: ["use pnpm"],
    });
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: agents,
      token: "t",
      port: 7777,
      rulesDir: RULES_DIR,
      memoryRoot: mem,
      ...prolog(agents),
    });
    const res = await app.request("http://127.0.0.1:7777/api/agents/coder", {
      headers: { authorization: "Bearer t" },
    });
    expect(res.status).toBe(200);
    // biome-ignore lint/suspicious/noExplicitAny: a JSON body checked field by field
    const body = (await res.json()) as Record<string, any>;
    expect(body.memory.dir).toBe(join(mem, "coder"));
    expect(body.memory.role[0].name).toBe("testing");
    expect(Array.isArray(body.memory.projects)).toBe(true);
    // The page reads the view; the flat render is no longer sent (step 3).
    expect(body.definition).not.toHaveProperty("memory");
  });
});
