// The read-only bridge to the human's Claude Code notes (ADR 0151): the pure
// parts, the reader over a temp Claude config dir, the overview, the recall
// tool. Nothing here touches the real ~/.claude.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultClaudeConfigDir,
  fsClaudeNotes,
} from "../src/features/memory/adapters/claude-fs.ts";
import { NO_PROJECT, runMemoryTool } from "../src/features/memory/app/act.ts";
import {
  bindClaudeNotes,
  recallClaude,
} from "../src/features/memory/app/claude.ts";
import { writeTopic } from "../src/features/memory/app/files.ts";
import { memoryDir, projectKey } from "../src/features/memory/app/names.ts";
import { memoryOverview } from "../src/features/memory/app/overview.ts";
import {
  MEMORY_TOOLS,
  toMemoryAction,
} from "../src/features/memory/app/tools.ts";
import {
  checkClaudeTopic,
  encodeProjectPath,
  parseIndex,
} from "../src/features/memory/domain/claude.ts";
import type { Store } from "../src/ports/store/store.ts";

let root: string;
let cfg: string;
let mem: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-claude-"));
  cfg = join(root, "claude");
  mem = join(root, "mem");
  mkdirSync(cfg);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const REPO = "/h/repo";
const notesDir = (repo: string) =>
  join(cfg, "projects", resolve(repo).replace(/[^A-Za-z0-9]/g, "-"), "memory");

/** Writes files into a repo's Claude notes folder. */
function claude(repo: string, files: Record<string, string>) {
  const dir = notesDir(repo);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
  }
}
const front = (name: string, description: string, type?: string) =>
  `---\nname: ${name}\ndescription: ${description}\n${type ? `metadata:\n  type: ${type}\n` : ""}---\n`;

/** Every file and folder under `dir` with its mtime and size. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      const st = statSync(path);
      out.push(`${relative(dir, path)} ${st.mtimeMs} ${st.size}`);
      if (st.isDirectory()) walk(path);
    }
  };
  walk(dir);
  return out;
}

describe("claude domain", () => {
  it("encodes a project path the way Claude Code names its folder", () => {
    expect(encodeProjectPath("/h/worktrees/architect@task@t_1")).toBe(
      "-h-worktrees-architect-task-t-1",
    );
    expect(encodeProjectPath("/home/a/x/.claude/y")).toBe(
      "-home-a-x--claude-y",
    );
  });

  it("reads the index lines and skips headings and junk", () => {
    const text = [
      "# Memory",
      "- [Testing](a.md) — how tests run",
      "just some words",
      "- [Style](b.md)",
    ].join("\n");
    expect(parseIndex(text)).toEqual([
      { title: "Testing", file: "a.md", hook: "how tests run" },
      { title: "Style", file: "b.md", hook: "" },
    ]);
  });

  it("accepts a hyphen or an en dash before the hook", () => {
    const entries = parseIndex("- [A](a.md) - one\n- [B](b.md) – two\n");
    expect(entries.map((e) => e.hook)).toEqual(["one", "two"]);
  });

  it("accepts a topic with or without .md and refuses paths and the index", () => {
    expect(checkClaudeTopic("a")).toEqual({ file: "a.md" });
    expect(checkClaudeTopic("a.md")).toEqual({ file: "a.md" });
    for (const bad of ["../x", "a/b", "a b", "", "MEMORY", "MEMORY.md"]) {
      expect(checkClaudeTopic(bad), bad).toHaveProperty("error");
    }
  });

  it("uses CLAUDE_CONFIG_DIR, else ~/.claude", () => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", cfg);
    expect(defaultClaudeConfigDir()).toBe(cfg);
    vi.stubEnv("CLAUDE_CONFIG_DIR", "");
    expect(defaultClaudeConfigDir()).toBe(join(homedir(), ".claude"));
  });
});

describe("claude reader", () => {
  it("reads the index and the notes, with an unknown type as null", () => {
    claude(REPO, {
      "MEMORY.md": "- [Testing](a.md) — how tests run\n",
      "a.md": `${front("Testing", "How tests run", "feedback")}Run pnpm test.\n`,
      "b.md": `${front("Other", "Something", "bogus")}Body b.\n`,
    });
    const src = fsClaudeNotes(cfg);
    expect(src.projectsDir).toBe(join(cfg, "projects"));
    const r = src.notesFor(REPO);
    expect(r.exists).toBe(true);
    expect(r.dir).toBe(notesDir(REPO));
    expect(r.index).toEqual([
      { title: "Testing", file: "a.md", hook: "how tests run" },
    ]);
    expect(r.notes.map((n) => n.file)).toEqual(["a.md", "b.md"]);
    expect(r.notes[0]).toMatchObject({
      name: "Testing",
      description: "How tests run",
      type: "feedback",
    });
    expect(r.notes[0]?.body).toContain("Run pnpm test.");
    expect(r.notes[1]?.type).toBeNull();
    expect(r.notes[0]?.modified).toBe(
      statSync(join(notesDir(REPO), "a.md")).mtime.toISOString(),
    );
  });

  it("lists broken notes by file stem and leaves out an unreadable one", () => {
    claude(REPO, {
      "plain.md": "just text\n",
      "bad.md": "---\nname: [oops\ndescription: x: y: z\n---\nbody here\n",
    });
    mkdirSync(join(notesDir(REPO), "folder.md"));
    const r = fsClaudeNotes(cfg).notesFor(REPO);
    expect(r.notes.map((n) => [n.file, n.name, n.description, n.type])).toEqual(
      [
        ["bad.md", "bad", "", null],
        ["plain.md", "plain", "", null],
      ],
    );
    expect(r.notes[0]?.body).toContain("body here");
    expect(r.notes[1]?.body).toContain("just text");
  });

  it("reports a missing folder as empty without throwing", () => {
    const r = fsClaudeNotes(cfg).notesFor("/h/none");
    expect(r).toMatchObject({ exists: false, index: [], notes: [] });
  });
});

describe("memory overview", () => {
  const X = "/r/x";
  const Y = "/r/y";
  const topic = (dir: string, name: string) =>
    writeTopic(dir, {
      name,
      description: `about ${name}`,
      always: false,
      modified: null,
      notes: ["n"],
    });
  let agents: { id: string; dir: string }[] = [];
  beforeEach(() => {
    agents = ["a", "b"].map((id) => ({ id, dir: join(root, "agents", id) }));
  });

  function fixture() {
    const a = memoryDir(mem, "a");
    topic(join(a, "role"), "testing");
    const key = projectKey(a, X, { create: true });
    topic(join(a, "projects", key), "pipeline");
    const orphan = join(memoryDir(mem, "b"), "projects", "orphan");
    topic(orphan, "lonely");
    claude(X, { "a.md": `${front("A", "about a", "user")}x\n` });
    bindClaudeNotes(fsClaudeNotes(cfg));
    return key;
  }

  it("groups agents by project path and attaches the Claude notes", () => {
    const key = fixture();
    const o = memoryOverview({ root: mem, agents, repos: [Y] });
    expect(o.root).toBe(mem);
    expect(o.roles.map((r) => r.agent)).toEqual(["a"]);
    expect(o.roles[0]?.topics[0]?.name).toBe("testing");
    const x = o.projects.find((p) => p.path === X);
    expect(x?.agents.map((g) => [g.agent, g.key])).toEqual([["a", key]]);
    expect(x?.agents[0]?.topics[0]?.name).toBe("pipeline");
    expect(x?.claude?.exists).toBe(true);
    expect(x?.claude?.notes.map((n) => n.file)).toEqual(["a.md"]);
    const orphan = o.projects.find((p) => p.path === null);
    expect(orphan?.agents.map((g) => [g.agent, g.key])).toEqual([
      ["b", "orphan"],
    ]);
    expect(orphan?.claude).toBeNull();
    expect(o.projects).toHaveLength(2);
  });

  it("lists a repo that has Claude notes but no agent topics, and leaves out one with neither", () => {
    fixture();
    claude(Y, { "z.md": "text\n" });
    const o = memoryOverview({
      root: mem,
      agents,
      repos: [Y, "/r/empty"],
    });
    const y = o.projects.find((p) => p.path === Y);
    expect(y?.agents).toEqual([]);
    expect(y?.claude?.notes.map((n) => n.file)).toEqual(["z.md"]);
    expect(o.projects.map((p) => p.path)).not.toContain("/r/empty");
  });

  it("never writes: every read leaves the tree as it was", () => {
    fixture();
    claude(REPO, { "MEMORY.md": "- [A](a.md) — h\n", "a.md": "text\n" });
    const before = snapshot(root);
    const src = fsClaudeNotes(cfg);
    src.notesFor(REPO);
    src.notesFor("/h/none");
    memoryOverview({ root: mem, agents, repos: [REPO, Y, "/h/none"] });
    recallClaude(REPO, "a");
    recallClaude(REPO, "nope");
    expect(snapshot(root)).toEqual(before);
  });
});

describe("recall with scope claude", () => {
  beforeEach(() => {
    claude(REPO, {
      "MEMORY.md": "- [Testing](a.md) — how tests run\n",
      "a.md": `${front("Testing", "How tests run", "feedback")}Use pnpm, not npm.\n`,
      "b.md": `${front("B", "Other", "user")}Body b.\n`,
    });
    bindClaudeNotes(fsClaudeNotes(cfg));
  });

  it("is parsed as a recall action and shown to the gate as [recall, claude]", () => {
    expect(toMemoryAction("recall", { scope: "claude", topic: "a" })).toEqual({
      action: { kind: "recall", scope: "claude", topic: "a" },
    });
    const recall = MEMORY_TOOLS.find((t) => t.name === "recall");
    const action = { kind: "recall", scope: "claude", topic: "a" };
    expect(recall?.term(action as never, {} as never)).toEqual([
      "recall",
      "claude",
    ]);
  });

  it("refuses remember and forget in the claude scope", () => {
    const read = { error: "the claude scope is read-only" };
    expect(
      toMemoryAction("remember", { scope: "claude", topic: "a", note: "n" }),
    ).toEqual(read);
    expect(
      toMemoryAction("forget", { scope: "claude", topic: "a", note: "n" }),
    ).toEqual(read);
  });

  it("returns the description and the body, with or without .md", () => {
    for (const topic of ["a", "a.md"]) {
      const text = recallClaude(REPO, topic);
      expect(text).toContain("How tests run");
      expect(text).toContain("Use pnpm, not npm.");
    }
  });

  it("refuses a path, the index and an unknown name, listing the notes", () => {
    for (const topic of ["../x", "MEMORY.md", "MEMORY"]) {
      expect(recallClaude(REPO, topic), topic).toMatch(/^error:/);
    }
    const nope = recallClaude(REPO, "nope");
    expect(nope).toMatch(/^error:/);
    expect(nope).toContain("a.md");
    expect(nope).toContain("b.md");
  });

  it("runs through the memory tool for the turn's project, and says so when there is none", () => {
    const ctx = (workspace?: string) => ({
      spec: { id: "coder", ...(workspace && { workspace }) },
      store: { tasks: { get: () => null } } as unknown as Store,
      thread: "t-main",
      memoryRoot: mem,
    });
    const action = { kind: "recall", scope: "claude", topic: "a" } as never;
    expect(runMemoryTool(action, ctx(REPO))).toContain("Use pnpm, not npm.");
    expect(runMemoryTool(action, ctx())).toBe(`error: ${NO_PROJECT}`);
  });
});
