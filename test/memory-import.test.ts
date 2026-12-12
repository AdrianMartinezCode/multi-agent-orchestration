import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { readTopic } from "../src/features/memory/app/files.ts";
import {
  applyImport,
  knownKeys,
  planImport,
} from "../src/features/memory/app/import.ts";
import { memoryDir } from "../src/features/memory/app/names.ts";

let root: string;
let agentDir: string;
let mem: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-import-"));
  agentDir = join(root, "agents", "coder");
  mkdirSync(join(agentDir, "memory"), { recursive: true });
  mem = memoryDir(join(root, "data", "memory"), "coder");
  store = new SqliteStore(join(root, "agents.db"));
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const task = (workspace: string) =>
  store.tasks.create({
    agent: "coder",
    requestedBy: "human",
    input: "x",
    workspace,
  });
const legacy = (text: string) =>
  writeFileSync(join(agentDir, "memory", "MEMORY.md"), text);
const notes = (dir: string) => readTopic(dir, "imported")?.notes;

describe("knownKeys", () => {
  it("maps task and spec workspaces by basename, leaving out ambiguous keys", () => {
    task("/r/text-to-audio");
    task("/r/one/app");
    task("/r/two/app");
    const spec = { id: "coder", workspace: "/r/spec-repo" } as AgentSpec;
    const keys = knownKeys(store, [spec]);
    expect(keys.get("text-to-audio")).toBe("/r/text-to-audio");
    expect(keys.get("spec-repo")).toBe("/r/spec-repo");
    expect(keys.has("app")).toBe(false);
  });
});

describe("planImport and applyImport", () => {
  it("carries headings, * bullets and duplicates that differ only in their msg tag", () => {
    legacy(
      "# Old notes\n\n* star bullet\n- same note <!-- msg:a -->\n- same note <!-- msg:b -->\nplain prose\n",
    );
    const plan = planImport(agentDir, new Map());
    if (!plan) throw new Error("no plan");
    applyImport(mem, plan);
    expect(notes(join(mem, "role"))).toEqual([
      "# Old notes",
      "star bullet",
      "same note <!-- msg:a -->",
      "same note <!-- msg:b -->",
      "plain prose",
    ]);
    expect(existsSync(join(agentDir, "memory", "MEMORY.md"))).toBe(false);
  });

  it("keeps the legacy file when fewer lines were written than read", () => {
    legacy("- one\n- two\n");
    const plan = planImport(agentDir, new Map());
    if (!plan) throw new Error("no plan");
    plan.role = ["one"];
    expect(() => applyImport(mem, plan)).toThrow(/wrote 1 of its 2 lines/);
    expect(existsSync(join(agentDir, "memory", "MEMORY.md"))).toBe(true);
  });

  it("is null without a legacy file", () => {
    rmSync(join(agentDir, "memory"), { recursive: true });
    expect(planImport(agentDir, new Map())).toBeNull();
  });

  it("routes notes naming a project to it, the rest to role, then deletes MEMORY.md", () => {
    task("/r/text-to-audio");
    task("/r/ml-test-repo");
    legacy(
      [
        "- text-to-audio: X <!-- msg:a -->",
        "- In ml-test-repo, Y <!-- msg:b -->",
        "- IN ML-TEST-REPO: W <!-- msg:d -->",
        "- Z <!-- msg:c -->",
        "",
      ].join("\n"),
    );
    const plan = planImport(agentDir, knownKeys(store, []));
    expect(plan?.file).toBe(join(agentDir, "memory", "MEMORY.md"));
    if (!plan) throw new Error("no plan");
    applyImport(mem, plan);

    const tta = join(mem, "projects", "text-to-audio");
    const ml = join(mem, "projects", "ml-test-repo");
    expect(notes(tta)).toEqual(["X <!-- msg:a -->"]);
    expect(notes(ml)).toEqual(["Y <!-- msg:b -->", "W <!-- msg:d -->"]);
    expect(readFileSync(join(tta, ".path"), "utf8").trim()).toBe(
      "/r/text-to-audio",
    );
    expect(readFileSync(join(ml, ".path"), "utf8").trim()).toBe(
      "/r/ml-test-repo",
    );
    expect(notes(join(mem, "role"))).toEqual(["Z <!-- msg:c -->"]);
    expect(readTopic(join(mem, "role"), "imported")?.description).toBe(
      "Notes moved from the old MEMORY.md; sort them into topics.",
    );
    expect(existsSync(join(agentDir, "memory"))).toBe(false);
  });

  it("keeps a note naming an ambiguous key in role", () => {
    task("/r/one/app");
    task("/r/two/app");
    legacy("- app: Q\n");
    const plan = planImport(agentDir, knownKeys(store, []));
    expect(plan?.projects).toEqual([]);
    expect(plan?.role).toEqual(["app: Q"]);
  });
});
