import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.ts";
import type * as RunModule from "../src/cli/run.ts";
import { startStack } from "../src/cli/stack.ts";
import { SqliteStore } from "../src/store.ts";

vi.mock("../src/cli/run.ts", async (importActual) => ({
  ...(await importActual<typeof RunModule>()),
  run: vi.fn(async () => {}),
  serve: vi.fn(async () => {}),
}));
vi.mock("../src/cli/stack.ts", () => ({
  startStack: vi.fn(async () => ({
    dispatcher: { runUntilIdle: async () => ({ turns: 0, stopped: "idle" }) },
    fireSchedules: () => 0,
    port: 0,
    token: "t",
    close: async () => {},
  })),
}));

const mocked = await import("../src/cli/run.ts");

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

  it("run passes memoryDir on to startStack", async () => {
    const { run } =
      await vi.importActual<typeof RunModule>("../src/cli/run.ts");
    const db = join(root, "agents.db");
    const store = new SqliteStore(db);
    try {
      await run(
        { store, db, agentsDir: root, out: () => {} },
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
