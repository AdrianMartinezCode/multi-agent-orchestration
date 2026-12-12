import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/adapters/cli/main.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { writeTopic } from "../src/features/memory/app/files.ts";

let root: string;
let db: string;
let agents: string;
let mem: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-memory-"));
  db = join(root, "agents.db");
  agents = join(root, "agents");
  mem = join(root, "mem");
  for (const id of ["builder", "writer"]) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(
      join(agents, id, "agent.md"),
      `---\nmodel: default\ncan_message: []\n---\nYou are ${id}.\n`,
    );
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [...args, "--db", db, "--agents", agents, "--memory", mem],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err };
}

const roleTopic = () =>
  writeTopic(join(mem, "builder", "role"), {
    name: "testing",
    description: "How tests run",
    always: false,
    modified: null,
    notes: ["use pnpm <!-- msg:m1 -->", "run vitest"],
  });

let legacy: string;
function withLegacy() {
  legacy = join(agents, "builder", "memory", "MEMORY.md");
  const store = new SqliteStore(db);
  store.tasks.create({
    agent: "builder",
    requestedBy: "human",
    input: "x",
    workspace: "/r/text-to-audio",
  });
  store.close();
  mkdirSync(join(agents, "builder", "memory"));
  writeFileSync(legacy, "- text-to-audio: X <!-- msg:a -->\n- Z\n");
}

describe("memory command", () => {
  it("memory <agent> --json prints the agent's memory view", async () => {
    roleTopic();
    const r = await cli("memory", "builder", "--json");
    expect(r.code).toBe(0);
    const view = JSON.parse(r.out.join("\n"));
    expect(view.dir).toBe(join(mem, "builder"));
    expect(view.role.map((t: { name: string }) => t.name)).toEqual(["testing"]);
    expect(view.projects).toEqual([]);
  });

  it("memory prints one summary line per agent", async () => {
    roleTopic();
    const r = await cli("memory");
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      "builder: role 1 topics (2 notes), 0 projects, 0 topics (0 notes)",
      "writer: role 0 topics (0 notes), 0 projects, 0 topics (0 notes)",
    ]);
  });

  it("memory import --dry-run prints the plan and changes nothing", async () => {
    withLegacy();
    const r = await cli("memory", "import", "--dry-run");
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `builder: role: 1, text-to-audio: 1; would delete ${legacy}`,
    );
    expect(existsSync(legacy)).toBe(true);
    expect(existsSync(mem)).toBe(false);
  });

  it("memory import --agent moves the notes and deletes MEMORY.md", async () => {
    withLegacy();
    const r = await cli("memory", "import", "--agent", "builder");
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `builder: role: 1, text-to-audio: 1; deleted ${legacy}`,
    );
    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(join(mem, "builder", "role", "imported.md"))).toBe(true);
    expect(
      existsSync(
        join(mem, "builder", "projects", "text-to-audio", "imported.md"),
      ),
    ).toBe(true);
  });
});
