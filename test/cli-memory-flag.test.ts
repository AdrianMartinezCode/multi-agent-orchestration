import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/adapters/cli/main.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type * as RunModule from "../src/main/run.ts";
import { startStack } from "../src/main/stack.ts";

vi.mock("../src/main/run.ts", async (importActual) => ({
  ...(await importActual<typeof RunModule>()),
  run: vi.fn(async () => {}),
  serve: vi.fn(async () => {}),
}));
vi.mock("../src/main/stack.ts", () => ({
  startStack: vi.fn(async () => ({
    dispatcher: { runUntilIdle: async () => ({ turns: 0, stopped: "idle" }) },
    fireSchedules: () => 0,
    port: 0,
    token: "t",
    close: async () => {},
  })),
}));

const mocked = await import("../src/main/run.ts");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-memory-flag-"));
  vi.clearAllMocks();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const args = () => ["--db", join(root, "agents.db"), "--agents", root];
const io = { out: () => {}, err: () => {} };

describe("--memory", () => {
  it("reaches serve and run as memoryDir", async () => {
    expect(await main(["serve", "--memory", "/x/mem", ...args()], io)).toBe(0);
    expect(vi.mocked(mocked.serve).mock.calls[0]?.[1]).toMatchObject({
      memoryDir: "/x/mem",
    });
    expect(
      await main(["run", "--once", "--memory", "/x/mem", ...args()], io),
    ).toBe(0);
    expect(vi.mocked(mocked.run).mock.calls[0]?.[1]).toMatchObject({
      memoryDir: "/x/mem",
    });
  });

  it("memory without --memory does not follow --agents to its data/memory", async () => {
    const agents = join(root, "agents");
    mkdirSync(join(agents, "writer"), { recursive: true });
    writeFileSync(
      join(agents, "writer", "agent.md"),
      "---\nmodel: m\ncan_message: []\n---\nHi.\n",
    );
    const lines: string[] = [];
    const out = { out: (l: string) => lines.push(l), err: () => {} };
    const argv = ["memory", "writer", "--db", join(root, "agents.db")];
    expect(await main([...argv, "--agents", agents], out)).toBe(0);
    expect(lines[0]).toBe(
      `memory of writer in ${resolve("data", "memory", "writer")}`,
    );
    expect(lines.join("\n")).not.toContain(join(root, "data", "memory"));
  });

  it("run passes memoryDir on to startStack", async () => {
    const { run } =
      await vi.importActual<typeof RunModule>("../src/main/run.ts");
    const db = join(root, "agents.db");
    const store = new SqliteStore(db);
    try {
      await run(
        {
          store,
          db,
          agentsDir: root,
          definitions: fsDefinitions(root),
          out: () => {},
        },
        { once: true, memoryDir: "/x/mem" },
      );
    } finally {
      store.close();
    }
    expect(vi.mocked(startStack).mock.calls[0]?.[0]).toMatchObject({
      memoryDir: "/x/mem",
    });
  });
});
