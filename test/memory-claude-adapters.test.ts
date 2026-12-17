// The Claude notes bridge (ADR 0151) through its adapters: the API routes and
// `pnpm cli memory --projects | --claude`. A temp Claude config dir and a temp
// memory root; the real ~/.claude is never read.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { fsClaudeNotes } from "../src/features/memory/adapters/claude-fs.ts";
import { bindClaudeNotes } from "../src/features/memory/app/claude.ts";
import { writeTopic } from "../src/features/memory/app/files.ts";
import { memoryDir, projectKey } from "../src/features/memory/app/names.ts";
import { main } from "../src/main/cli-main.ts";
import { systemClock } from "./clock.ts";
import { prolog, RULES_DIR } from "./prolog.ts";

const X = "/r/x";
const Y = "/r/y";
const BASE = "http://127.0.0.1:7777";

let root: string;
let cfg: string;
let agents: string;
let mem: string;
let db: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-claude-adapters-"));
  cfg = join(root, "claude");
  agents = join(root, "agents");
  mem = join(root, "mem");
  db = join(root, "agents.db");
  mkdirSync(cfg);
  mkdirSync(join(agents, "coder"), { recursive: true });
  writeFileSync(
    join(agents, "coder", "agent.md"),
    "---\nmodel: default\ncan_message: []\n---\nYou are coder.\n",
  );
  // Agent `coder` has a topic in project X; Claude has notes for X and Y.
  const dir = memoryDir(mem, "coder");
  const key = projectKey(dir, X, { create: true });
  writeTopic(join(dir, "projects", key), {
    name: "pipeline",
    description: "about the pipeline",
    always: false,
    modified: null,
    notes: ["deploy on tag"],
  });
  for (const [repo, file] of [
    [X, "x-note.md"],
    [Y, "y-note.md"],
  ] as const) {
    const notes = join(
      cfg,
      "projects",
      resolve(repo).replace(/[^A-Za-z0-9]/g, "-"),
      "memory",
    );
    mkdirSync(notes, { recursive: true });
    writeFileSync(
      join(notes, file),
      "---\nname: N\ndescription: d\nmetadata:\n  type: user\n---\nbody\n",
    );
  }
  bindClaudeNotes(fsClaudeNotes(cfg));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("API routes", () => {
  let store: SqliteStore;
  beforeEach(() => {
    store = new SqliteStore(db);
  });
  afterEach(() => store.close());

  const get = (path: string) => {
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
    return app.request(`${BASE}${path}`, {
      headers: { authorization: "Bearer t" },
    });
  };

  it("GET /api/memory returns the overview with the Claude notes of a known project", async () => {
    const res = await get("/api/memory");
    expect(res.status).toBe(200);
    // biome-ignore lint/suspicious/noExplicitAny: a JSON body checked field by field
    const body = (await res.json()) as Record<string, any>;
    expect(body.root).toBe(mem);
    const x = body.projects.find((p: { path: string }) => p.path === X);
    expect(x.agents.map((a: { agent: string }) => a.agent)).toEqual(["coder"]);
    expect(x.agents[0].topics[0].name).toBe("pipeline");
    expect(x.claude.notes.map((n: { file: string }) => n.file)).toEqual([
      "x-note.md",
    ]);
  });

  it("GET /api/memory includes a task's workspace that has Claude notes", async () => {
    store.tasks.create({
      agent: "coder",
      requestedBy: "human",
      input: "x",
      workspace: Y,
    });
    const body = (await (await get("/api/memory")).json()) as {
      projects: { path: string | null; claude: { exists: boolean } | null }[];
    };
    const y = body.projects.find((p) => p.path === Y);
    expect(y?.claude?.exists).toBe(true);
  });

  it("GET /api/memory/claude?path= returns the notes of that project", async () => {
    const res = await get(`/api/memory/claude?path=${encodeURIComponent(Y)}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      exists: boolean;
      notes: { file: string; type: string | null }[];
    };
    expect(body.exists).toBe(true);
    expect(body.notes.map((n) => [n.file, n.type])).toEqual([
      ["y-note.md", "user"],
    ]);
  });

  it("GET /api/memory/claude without a path is a 400", async () => {
    expect((await get("/api/memory/claude")).status).toBe(400);
  });
});

describe("pnpm cli memory", () => {
  beforeEach(() => vi.stubEnv("CLAUDE_CONFIG_DIR", cfg));

  async function cli(...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(
      [...args, "--db", db, "--agents", agents, "--memory", mem],
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    );
    return { code, out, err };
  }

  it("--projects prints each project's path, the agents' topics and the Claude notes", async () => {
    const r = await cli("memory", "--projects");
    expect(r.code).toBe(0);
    const text = r.out.join("\n");
    expect(text).toContain(X);
    expect(text).toContain("coder");
    expect(text).toContain("pipeline");
    expect(text).toContain("x-note.md");
  });

  it("--claude <path> --json prints the project's Claude notes", async () => {
    const r = await cli("memory", "--claude", Y, "--json");
    expect(r.code).toBe(0);
    const notes = JSON.parse(r.out.join("\n"));
    expect(notes.exists).toBe(true);
    expect(notes.notes.map((n: { file: string }) => n.file)).toEqual([
      "y-note.md",
    ]);
  });

  it("--claude with no path reads the notes of the current directory", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(X);
    const r = await cli("memory", "--claude", "--json");
    expect(r.code).toBe(0);
    const notes = JSON.parse(r.out.join("\n"));
    expect(notes.notes.map((n: { file: string }) => n.file)).toEqual([
      "x-note.md",
    ]);
  });
});
