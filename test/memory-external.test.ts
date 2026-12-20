// Outside sessions list and read any agent's notes and propose an edit or a
// delete of one note; the note changes only when the human confirms that one
// change (ADR 0169).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import {
  ChangeConflictError,
  confirmChange,
  rejectChange,
} from "../src/features/memory/app/changes.ts";
import { readTopic, writeTopic } from "../src/features/memory/app/files.ts";
import { memoryDir, projectKey } from "../src/features/memory/app/names.ts";
import { type NoteView, noteId } from "../src/features/memory/app/notes.ts";
import type { MemoryChange } from "../src/features/memory/ports/changes.ts";
import { main } from "../src/main/cli-main.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";

let h: Harness;
let app: Hono;
let term: string;
let memoryRoot: string;
beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [] });
  memoryRoot = join(h.root, "data", "memory");
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    events: new EventBus(),
    memoryRoot,
    ...prolog(agentsDir),
  });
  term = h.store.externals.add("term").token;
});
afterEach(() => h.cleanup());

const BASE = "http://127.0.0.1:7777";

async function mcp(method: string, params: unknown, bearer = term) {
  const res = await app.request(`${BASE}/mcp/external`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await res.json()) as { result: Record<string, unknown> }).result;
}

/** Calls a tool; the parsed JSON, or the error text. */
async function tool(
  name: string,
  args: Record<string, unknown>,
  bearer = term,
) {
  const r = (await mcp("tools/call", { name, arguments: args }, bearer)) as {
    isError?: boolean;
    content: { text: string }[];
  };
  const body = r.content[0]?.text ?? "";
  return r.isError ? body : (JSON.parse(body) as Record<string, unknown>);
}

const page = (path: string, init: RequestInit = {}, bearer = "page-token") =>
  app.request(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${bearer}`,
      "content-type": "application/json",
    },
  });

const ctx = () => ({
  store: h.store,
  memoryRoot,
  definitions: fsDefinitions(join(h.root, "agents")),
});

// ---- notes on disk ----

const roleDir = (agent = "writer") =>
  join(memoryDir(memoryRoot, agent), "role");
const projectDir = (repo: string, agent = "writer") => {
  const mem = memoryDir(memoryRoot, agent);
  return join(mem, "projects", projectKey(mem, repo, { create: true }));
};
const keyOf = (repo: string, agent = "writer") =>
  projectKey(memoryDir(memoryRoot, agent), repo, { create: true });

const put = (dir: string, name: string, notes: string[]) =>
  writeTopic(dir, {
    name,
    description: `about ${name}`,
    always: false,
    modified: null,
    notes,
  });
const fileOf = (dir: string, name: string) => join(dir, `${name}.md`);
const bytes = (path: string) => readFileSync(path, "utf8");
const notesOf = (dir: string, name: string) => readTopic(dir, name)?.notes;

const TAGGED = ["Short <!-- msg:m1 -->", "Plain"];
/** The writer's role topic `style`; the path of its file. */
function seed(notes = TAGGED) {
  put(roleDir(), "style", notes);
  return fileOf(roleDir(), "style");
}
const idOf = (text: string, topic = "style", agent = "writer") =>
  noteId(agent, "role", null, topic, text);

// ---- tools ----

type Proposed = { change: MemoryChange; status: string; next: string };

/** Proposes through the tool; throws the error text when the tool refuses. */
async function propose(
  name: "edit_memory" | "delete_memory",
  args: Record<string, unknown>,
  bearer = term,
): Promise<Proposed> {
  const out = await tool(name, { agent: "writer", ...args }, bearer);
  if (typeof out === "string") throw new Error(out);
  return out as unknown as Proposed;
}
const edit = (note_id: string, text: string) =>
  propose("edit_memory", { note_id, text });
const del = (note_id: string) => propose("delete_memory", { note_id });

const listed = async (args: Record<string, unknown>) => {
  const out = await tool("list_memory", args);
  if (typeof out === "string") throw new Error(out);
  return (out as { notes: NoteView[] }).notes;
};

const stored = () => h.store.memoryChanges.all();
const status = (id: string) => h.store.memoryChanges.get(id)?.status;

describe("note ids", () => {
  it("is n_ and the first 12 hex of sha256 over agent, scope, project, topic and text", () => {
    const hex = createHash("sha256")
      .update(["writer", "role", "", "style", "Short"].join("\0"))
      .digest("hex")
      .slice(0, 12);
    expect(noteId("writer", "role", null, "style", "Short")).toBe(`n_${hex}`);
    const project = createHash("sha256")
      .update(["writer", "project", "app", "style", "Short"].join("\0"))
      .digest("hex")
      .slice(0, 12);
    expect(noteId("writer", "project", "app", "style", "Short")).toBe(
      `n_${project}`,
    );
  });

  it("changes with each of its parts", () => {
    const base = noteId("writer", "role", null, "style", "Short");
    const others = [
      noteId("planner", "role", null, "style", "Short"),
      noteId("writer", "project", null, "style", "Short"),
      noteId("writer", "project", "app", "style", "Short"),
      noteId("writer", "role", null, "tools", "Short"),
      noteId("writer", "role", null, "style", "Brief"),
    ];
    expect(new Set([base, ...others]).size).toBe(6);
  });
});

describe("the tools are offered to every outside caller", () => {
  it("lists list_memory, read_memory, edit_memory and delete_memory, and none that decides a change", async () => {
    const { tools } = (await mcp("tools/list", {})) as {
      tools: { name: string }[];
    };
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "list_memory",
        "read_memory",
        "edit_memory",
        "delete_memory",
      ]),
    );
    expect(
      names.filter(
        (n) => /memory/.test(n) && /confirm|reject|apply|decide/.test(n),
      ),
    ).toEqual([]);
  });
});

describe("list_memory", () => {
  it("lists another agent's role notes with ids and no origin for untagged notes", async () => {
    seed(["Short", "Plain"]);
    const notes = await listed({ agent: "writer" });
    const modified = readTopic(roleDir(), "style")?.modified;
    expect(modified).toEqual(expect.any(String));
    expect(notes).toEqual(
      ["Short", "Plain"].map((text) => ({
        id: idOf(text),
        agent: "writer",
        scope: "role",
        project: null,
        topic: "style",
        text,
        origin_task: null,
        created: null,
        topic_modified: modified,
        read_only: false,
        pending_change: null,
      })),
    );
  });

  it("shows a project note with its project key and path", async () => {
    const dir = projectDir("/r/app");
    put(dir, "pipeline", ["Run lint first"]);
    const key = keyOf("/r/app");
    const notes = await listed({ agent: "writer" });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: noteId("writer", "project", key, "pipeline", "Run lint first"),
      scope: "project",
      project: { key, path: "/r/app" },
      topic: "pipeline",
      text: "Run lint first",
    });
  });

  it("takes the origin task and time of a note from the message its tag names", async () => {
    const m = h.store.enqueue({
      thread: "task:t_x",
      from: "human",
      to: "writer",
      kind: "tell",
      body: "x",
      hops: 0,
    });
    seed([`Short <!-- msg:${m.id} -->`]);
    const [note] = await listed({ agent: "writer" });
    expect(note).toMatchObject({
      text: "Short",
      origin_task: "t_x",
      created: m.createdAt,
    });
  });

  it("takes the origin task and time of a note from the feedback its tag names", async () => {
    const fb = h.store.feedback.upsert({
      taskId: "t_rated",
      agent: "writer",
      givenBy: "human",
      source: "user",
      rating: "bad",
      categories: [],
      status: "new",
    });
    seed([`Short <!-- msg:${fb.id} -->`]);
    const [note] = await listed({ agent: "writer" });
    expect(note).toMatchObject({
      text: "Short",
      origin_task: "t_rated",
      created: fb.createdAt,
    });
  });

  it("filters by scope, by project and by topic", async () => {
    put(roleDir(), "style", ["Short"]);
    put(roleDir(), "tools", ["Use pnpm"]);
    put(projectDir("/r/app"), "pipeline", ["Run lint first"]);
    put(projectDir("/r/other"), "pipeline", ["Other repo"]);
    const texts = async (args: Record<string, unknown>) =>
      (await listed({ agent: "writer", ...args })).map((n) => n.text).sort();
    expect(await texts({ scope: "role" })).toEqual(["Short", "Use pnpm"]);
    expect(await texts({ scope: "project" })).toEqual([
      "Other repo",
      "Run lint first",
    ]);
    expect(await texts({ project: keyOf("/r/app") })).toEqual([
      "Run lint first",
    ]);
    expect(await texts({ topic: "tools" })).toEqual(["Use pnpm"]);
  });

  it("is empty for an agent with no notes", async () => {
    expect(await listed({ agent: "planner" })).toEqual([]);
  });

  it("refuses the claude scope", async () => {
    seed(["Short", "Plain"]);
    expect(await listed({ agent: "writer" })).toHaveLength(2);
    const out = await tool("list_memory", { agent: "writer", scope: "claude" });
    expect(out).toMatch(/^error:/);
    expect(out).not.toMatch(/unknown tool/);
  });

  it("refuses an unknown agent and a path as an agent", async () => {
    seed(["Short", "Plain"]);
    expect(await listed({ agent: "writer" })).toHaveLength(2);
    for (const agent of ["nobody", "../x"]) {
      const out = await tool("list_memory", { agent });
      expect(out).toMatch(/^error:/);
      expect(out).not.toMatch(/unknown tool/);
    }
  });
});

describe("read_memory", () => {
  it("returns the note fields and the topic's description", async () => {
    seed(["Short", "Plain"]);
    const out = await tool("read_memory", {
      agent: "writer",
      note_id: idOf("Plain"),
    });
    expect(out).toMatchObject({
      id: idOf("Plain"),
      agent: "writer",
      scope: "role",
      project: null,
      topic: "style",
      text: "Plain",
      origin_task: null,
      created: null,
      read_only: false,
      pending_change: null,
      description: "about style",
    });
  });

  it("says not found for an unknown note id", async () => {
    seed();
    const out = await tool("read_memory", {
      agent: "writer",
      note_id: "n_000000000000",
    });
    expect(out).toMatch(/^error:.*not found/);
  });

  it("does not find a note under another agent", async () => {
    seed();
    const out = await tool("read_memory", {
      agent: "planner",
      note_id: idOf("Plain"),
    });
    expect(out).toMatch(/not found/);
  });
});

describe("edit_memory and delete_memory propose and write nothing", () => {
  it("an edit stores one pending change and answers proposed with where to confirm", async () => {
    const file = seed();
    const before = bytes(file);
    const id = idOf("Short");
    const out = await edit(id, "Brief");
    expect(out.status).toBe("proposed");
    expect(out.change).toMatchObject({
      agent: "writer",
      scope: "role",
      projectKey: null,
      topic: "style",
      noteId: id,
      op: "edit",
      oldText: "Short",
      newText: "Brief",
      status: "pending",
      proposedBy: "external:term",
    });
    expect(out.next).toContain("/memory?agent=writer");
    expect(out.next).toContain(`pnpm cli memory confirm ${out.change.id}`);
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ id: out.change.id, status: "pending" });
    expect(bytes(file)).toBe(before);
  });

  it("a delete stores a pending change with no new text", async () => {
    const file = seed();
    const before = bytes(file);
    const out = await del(idOf("Plain"));
    expect(out.status).toBe("proposed");
    expect(out.change).toMatchObject({
      op: "delete",
      oldText: "Plain",
      newText: null,
      status: "pending",
      proposedBy: "external:term",
    });
    expect(out.next).toContain("/memory?agent=writer");
    expect(out.next).toContain(`pnpm cli memory confirm ${out.change.id}`);
    expect(bytes(file)).toBe(before);
  });

  it("proposes a change to a project note", async () => {
    const dir = projectDir("/r/app");
    put(dir, "pipeline", ["Run lint first"]);
    const key = keyOf("/r/app");
    const file = fileOf(dir, "pipeline");
    const before = bytes(file);
    const id = noteId("writer", "project", key, "pipeline", "Run lint first");
    const out = await edit(id, "Run lint and types first");
    expect(out.change).toMatchObject({
      scope: "project",
      projectKey: key,
      topic: "pipeline",
      noteId: id,
      oldText: "Run lint first",
    });
    expect(bytes(file)).toBe(before);
  });

  it("accepts text of exactly 300 characters", async () => {
    seed();
    const out = await edit(idOf("Short"), "x".repeat(300));
    expect(out.change.newText).toBe("x".repeat(300));
  });

  it("shows the pending change on its note in list_memory and read_memory", async () => {
    seed();
    const out = await edit(idOf("Short"), "Brief");
    const notes = await listed({ agent: "writer" });
    expect(notes.map((n) => [n.text, n.pending_change])).toEqual([
      ["Short", out.change.id],
      ["Plain", null],
    ]);
    expect(
      await tool("read_memory", { agent: "writer", note_id: idOf("Short") }),
    ).toMatchObject({ pending_change: out.change.id });
  });

  it("a second proposal for the same note marks the first replaced", async () => {
    const file = seed();
    const first = await edit(idOf("Short"), "Brief");
    const second = await del(idOf("Short"));
    expect(status(first.change.id)).toBe("replaced");
    expect(status(second.change.id)).toBe("pending");
    expect(h.store.memoryChanges.pending().map((c) => c.id)).toEqual([
      second.change.id,
    ]);
    const before = bytes(file);
    expect(() => confirmChange(ctx(), first.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(bytes(file)).toBe(before);
    expect(status(first.change.id)).toBe("replaced");
  });

  it("proposals for different notes stay pending side by side", async () => {
    seed();
    const a = await edit(idOf("Short"), "Brief");
    const b = await edit(idOf("Plain"), "Simple");
    expect([status(a.change.id), status(b.change.id)]).toEqual([
      "pending",
      "pending",
    ]);
  });
});

describe("refusals store nothing and touch no file", () => {
  type Case = [string, () => Promise<unknown>, RegExp?];
  const cases = (): Case[] => [
    [
      "empty text",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "",
        }),
    ],
    [
      "whitespace-only text",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: " \n\t ",
        }),
    ],
    [
      "text over 300 characters",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "x".repeat(301),
        }),
    ],
    [
      "text equal to the current text",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "Short",
        }),
    ],
    [
      "text equal to another note in the topic",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "Plain",
        }),
    ],
    [
      "text with a complete msg tag",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "foo <!-- msg:x -->",
        }),
    ],
    [
      "text with an opened msg tag that is never closed",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "foo <!-- msg:x",
        }),
    ],
    [
      "text with a closing comment mark",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: idOf("Short"),
          text: "foo --> bar",
        }),
    ],
    [
      "an edit of an unknown note",
      () =>
        tool("edit_memory", {
          agent: "writer",
          note_id: "n_000000000000",
          text: "x",
        }),
      /not found/,
    ],
    [
      "a delete of an unknown note",
      () =>
        tool("delete_memory", { agent: "writer", note_id: "n_000000000000" }),
      /not found/,
    ],
    [
      "an edit for an unknown agent",
      () =>
        tool("edit_memory", {
          agent: "nobody",
          note_id: idOf("Short"),
          text: "x",
        }),
    ],
    [
      "a delete for an unknown agent",
      () => tool("delete_memory", { agent: "nobody", note_id: idOf("Short") }),
    ],
    [
      "an edit for the agent ../x",
      () =>
        tool("edit_memory", {
          agent: "../x",
          note_id: idOf("Short"),
          text: "x",
        }),
    ],
    [
      "a delete for the agent ../x",
      () => tool("delete_memory", { agent: "../x", note_id: idOf("Short") }),
    ],
    [
      "a note under another agent",
      () => tool("delete_memory", { agent: "planner", note_id: idOf("Short") }),
    ],
  ];

  it.each(cases().map((c) => c[0]))("refuses %s", async (name) => {
    const file = seed();
    const before = bytes(file);
    const [, run, pattern] = cases().find((c) => c[0] === name) as Case;
    const out = await run();
    expect(out).toEqual(expect.stringMatching(pattern ?? /^error:/));
    expect(typeof out).toBe("string");
    expect(stored()).toEqual([]);
    expect(bytes(file)).toBe(before);
  });

  it("refuses a note of the read-only legacy topic", async () => {
    seed();
    const legacy = join(h.root, "agents", "writer", "memory");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "MEMORY.md"), "- old note\n");
    const before = bytes(join(legacy, "MEMORY.md"));
    const id = noteId("writer", "role", null, "legacy", "old note");
    for (const out of [
      await tool("edit_memory", { agent: "writer", note_id: id, text: "new" }),
      await tool("delete_memory", { agent: "writer", note_id: id }),
    ]) {
      expect(out).toMatch(/^error:/);
    }
    expect(stored()).toEqual([]);
    expect(bytes(join(legacy, "MEMORY.md"))).toBe(before);
  });
});

describe("no shortcut for a trusted or approving caller", () => {
  it("a caller the human trusts with relayed answers still only proposes", async () => {
    h.store.externals.setTrustAnswers("term", true);
    const file = seed();
    const before = bytes(file);
    const out = await edit(idOf("Short"), "Brief");
    expect(out.status).toBe("proposed");
    expect(out.change.status).toBe("pending");
    expect(bytes(file)).toBe(before);
  });

  it("a caller that may decide approvals still only proposes", async () => {
    const boss = h.store.externals.add("boss", { canApprove: true }).token;
    h.store.externals.setTrustAnswers("boss", true);
    const file = seed();
    const before = bytes(file);
    const out = await propose(
      "edit_memory",
      { note_id: idOf("Short"), text: "Brief" },
      boss,
    );
    expect(out.status).toBe("proposed");
    expect(out.change).toMatchObject({
      status: "pending",
      proposedBy: "external:boss",
    });
    expect(bytes(file)).toBe(before);
  });

  it("list_approvals does not list the change and decide_approval cannot confirm it", async () => {
    const boss = h.store.externals.add("boss", { canApprove: true }).token;
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    const before = bytes(file);
    const approvals = await tool("list_approvals", {}, boss);
    expect(JSON.stringify(approvals)).not.toContain(out.change.id);
    const decided = await tool(
      "decide_approval",
      { approval_id: out.change.id, approve: true },
      boss,
    );
    expect(typeof decided).toBe("string");
    expect(status(out.change.id)).toBe("pending");
    expect(bytes(file)).toBe(before);
  });
});

describe("the human confirms with confirmChange", () => {
  it("an edit replaces the text, keeps the msg tag and leaves other notes", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    const done = confirmChange(ctx(), out.change.id);
    expect(done).toMatchObject({
      id: out.change.id,
      status: "applied",
      decidedBy: "human",
    });
    expect(notesOf(roleDir(), "style")).toEqual([
      "Brief <!-- msg:m1 -->",
      "Plain",
    ]);
    expect(readTopic(roleDir(), "style")?.description).toBe("about style");
    expect(status(out.change.id)).toBe("applied");
    expect(existsSync(file)).toBe(true);
  });

  it("applies an edit to a project note", async () => {
    const dir = projectDir("/r/app");
    put(dir, "pipeline", ["Run lint first", "Tag it"]);
    const id = noteId(
      "writer",
      "project",
      keyOf("/r/app"),
      "pipeline",
      "Run lint first",
    );
    const out = await edit(id, "Run lint and types first");
    confirmChange(ctx(), out.change.id);
    expect(notesOf(dir, "pipeline")).toEqual([
      "Run lint and types first",
      "Tag it",
    ]);
  });

  it("a delete removes that line only", async () => {
    seed();
    const out = await del(idOf("Short"));
    expect(confirmChange(ctx(), out.change.id)).toMatchObject({
      status: "applied",
      decidedBy: "human",
    });
    expect(notesOf(roleDir(), "style")).toEqual(["Plain"]);
  });

  it("deleting the last note removes the topic file", async () => {
    const file = seed(["Only"]);
    const out = await del(idOf("Only"));
    confirmChange(ctx(), out.change.id);
    expect(readTopic(roleDir(), "style")).toBeNull();
    expect(existsSync(file)).toBe(false);
  });

  it("a second confirm of an applied change is a conflict and writes nothing", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    confirmChange(ctx(), out.change.id);
    const after = bytes(file);
    expect(() => confirmChange(ctx(), out.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(bytes(file)).toBe(after);
    expect(status(out.change.id)).toBe("applied");
  });

  it("a note that changed after the proposal makes the change stale and writes nothing", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    put(roleDir(), "style", ["Shorter <!-- msg:m1 -->", "Plain"]);
    const before = bytes(file);
    expect(() => confirmChange(ctx(), out.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(status(out.change.id)).toBe("stale");
    expect(bytes(file)).toBe(before);
  });

  it("a note that was removed after the proposal makes a delete stale", async () => {
    const file = seed();
    const out = await del(idOf("Plain"));
    put(roleDir(), "style", ["Short <!-- msg:m1 -->"]);
    const before = bytes(file);
    expect(() => confirmChange(ctx(), out.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(status(out.change.id)).toBe("stale");
    expect(bytes(file)).toBe(before);
  });

  it("an unknown change id is not found", () => {
    expect(() => confirmChange(ctx(), "mc_nope")).toThrow(/not found/);
  });
});

describe("the human rejects with rejectChange", () => {
  it("marks the change rejected with the reason and leaves the file as it was", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    const before = bytes(file);
    expect(rejectChange(ctx(), out.change.id, "not now")).toMatchObject({
      id: out.change.id,
      status: "rejected",
      decidedBy: "human",
      reason: "not now",
    });
    expect(bytes(file)).toBe(before);
    expect(h.store.memoryChanges.pending()).toEqual([]);
  });

  it("a rejected change cannot be confirmed", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    rejectChange(ctx(), out.change.id);
    const before = bytes(file);
    expect(() => confirmChange(ctx(), out.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(bytes(file)).toBe(before);
    expect(status(out.change.id)).toBe("rejected");
  });

  it("an applied change cannot be rejected", async () => {
    seed();
    const out = await edit(idOf("Short"), "Brief");
    confirmChange(ctx(), out.change.id);
    expect(() => rejectChange(ctx(), out.change.id)).toThrow(
      ChangeConflictError,
    );
    expect(status(out.change.id)).toBe("applied");
  });
});

describe("the page's routes", () => {
  const post = (
    id: string,
    verb: "confirm" | "reject",
    body = {},
    bearer?: string,
  ) =>
    page(
      `/api/memory/changes/${id}/${verb}`,
      { method: "POST", body: JSON.stringify(body) },
      bearer,
    );

  it("GET /api/memory/changes?status=pending lists the pending changes", async () => {
    seed();
    const a = await edit(idOf("Short"), "Brief");
    const b = await del(idOf("Plain"));
    rejectChange(ctx(), b.change.id);
    const res = await page("/api/memory/changes?status=pending");
    expect(res.status).toBe(200);
    const list = (await res.json()) as MemoryChange[];
    expect(list.map((c) => c.id)).toEqual([a.change.id]);
    expect(list[0]).toMatchObject({
      agent: "writer",
      op: "edit",
      oldText: "Short",
      newText: "Brief",
    });
  });

  it("POST confirm applies the change and returns it", async () => {
    seed();
    const out = await edit(idOf("Short"), "Brief");
    const res = await post(out.change.id, "confirm");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: out.change.id,
      status: "applied",
      decidedBy: "human",
    });
    expect(notesOf(roleDir(), "style")).toEqual([
      "Brief <!-- msg:m1 -->",
      "Plain",
    ]);
  });

  it("POST confirm twice is 409 and writes nothing the second time", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    expect((await post(out.change.id, "confirm")).status).toBe(200);
    const after = bytes(file);
    expect((await post(out.change.id, "confirm")).status).toBe(409);
    expect(bytes(file)).toBe(after);
  });

  it("POST confirm of a stale change is 409 and marks it stale", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    put(roleDir(), "style", ["Shorter", "Plain"]);
    const before = bytes(file);
    expect((await post(out.change.id, "confirm")).status).toBe(409);
    expect(status(out.change.id)).toBe("stale");
    expect(bytes(file)).toBe(before);
  });

  it("POST confirm of a replaced change is 409", async () => {
    const file = seed();
    const first = await edit(idOf("Short"), "Brief");
    await edit(idOf("Short"), "Terse");
    const before = bytes(file);
    expect((await post(first.change.id, "confirm")).status).toBe(409);
    expect(bytes(file)).toBe(before);
  });

  it("POST reject with a reason returns the rejected change and leaves the file", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    const before = bytes(file);
    const res = await post(out.change.id, "reject", { reason: "wrong" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: out.change.id,
      status: "rejected",
      reason: "wrong",
    });
    expect(bytes(file)).toBe(before);
  });

  it("POST reject of a change that is no longer pending is 409", async () => {
    seed();
    const out = await edit(idOf("Short"), "Brief");
    await post(out.change.id, "confirm");
    expect((await post(out.change.id, "reject")).status).toBe(409);
    expect(status(out.change.id)).toBe("applied");
  });

  it("an unknown change id is 404 on confirm and reject", async () => {
    // A known change is rejected first, so a missing route is not mistaken for a 404.
    const known = h.store.memoryChanges.propose({
      agent: "writer",
      scope: "role",
      projectKey: null,
      topic: "style",
      noteId: "n_000000000000",
      op: "delete",
      oldText: "Short",
      newText: null,
      proposedBy: "external:term",
    });
    expect((await post(known.id, "reject")).status).toBe(200);
    expect((await post("mc_nope", "confirm")).status).toBe(404);
    expect((await post("mc_nope", "reject")).status).toBe(404);
  });

  it("is the page's alone: no token or a session's token is refused", async () => {
    const file = seed();
    const out = await edit(idOf("Short"), "Brief");
    const before = bytes(file);
    for (const bearer of ["", term]) {
      const refused = [
        await page("/api/memory/changes?status=pending", {}, bearer),
        await post(out.change.id, "confirm", {}, bearer),
        await post(out.change.id, "reject", {}, bearer),
      ];
      for (const res of refused) expect([401, 403]).toContain(res.status);
    }
    expect(status(out.change.id)).toBe("pending");
    expect(bytes(file)).toBe(before);
  });
});

describe("pnpm cli memory changes, confirm and reject", () => {
  let db: string;
  beforeEach(() => {
    db = join(h.root, "cli.db");
  });

  async function cli(...args: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(
      [
        ...args,
        "--db",
        db,
        "--agents",
        join(h.root, "agents"),
        "--memory",
        memoryRoot,
      ],
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    );
    return { code, out: out.join("\n"), err };
  }

  /** A pending edit of the writer's `Short` note, stored in the CLI's database. */
  function proposeInDb(noteIdOf = idOf("Short")) {
    const s = new SqliteStore(db);
    const c = s.memoryChanges.propose({
      agent: "writer",
      scope: "role",
      projectKey: null,
      topic: "style",
      noteId: noteIdOf,
      op: "edit",
      oldText: "Short",
      newText: "Brief",
      proposedBy: "external:term",
    });
    s.close();
    return c;
  }
  const statusInDb = (id: string) => {
    const s = new SqliteStore(db);
    const c = s.memoryChanges.get(id);
    s.close();
    return c?.status;
  };

  it("memory changes lists the pending change with agent, topic and both texts", async () => {
    seed();
    const c = proposeInDb("n_000000000000");
    const r = await cli("memory", "changes");
    expect(r.code).toBe(0);
    for (const part of [c.id, "writer", "style", "Short", "Brief"]) {
      expect(r.out).toContain(part);
    }
  });

  it("memory changes hides decided changes unless --all, and --json prints them", async () => {
    seed();
    const c = proposeInDb("n_000000000000");
    const s = new SqliteStore(db);
    s.memoryChanges.decide(c.id, "rejected", "human");
    s.close();
    expect((await cli("memory", "changes")).out).not.toContain(c.id);
    expect((await cli("memory", "changes", "--all")).out).toContain(c.id);
    const json = JSON.parse(
      (await cli("memory", "changes", "--all", "--json")).out,
    );
    expect(json.map((x: MemoryChange) => x.id)).toEqual([c.id]);
  });

  it("memory confirm applies the change and prints agent, topic, old and new text", async () => {
    seed();
    const c = proposeInDb();
    const r = await cli("memory", "confirm", c.id);
    expect(r.code).toBe(0);
    for (const part of ["writer", "style", "Short", "Brief"]) {
      expect(r.out).toContain(part);
    }
    expect(notesOf(roleDir(), "style")).toEqual([
      "Brief <!-- msg:m1 -->",
      "Plain",
    ]);
    expect(statusInDb(c.id)).toBe("applied");
  });

  it("memory reject --reason rejects the change and leaves the file", async () => {
    const file = seed();
    const before = bytes(file);
    const c = proposeInDb();
    const r = await cli("memory", "reject", c.id, "--reason", "no thanks");
    expect(r.code).toBe(0);
    expect(statusInDb(c.id)).toBe("rejected");
    expect(bytes(file)).toBe(before);
  });
});
