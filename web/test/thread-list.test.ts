import { describe, expect, it } from "vitest";
import { initialState, type Row, type UiState } from "../src/model.ts";
import {
  filterCounts,
  filterEntries,
  groupEntries,
  type ListEntry,
  listEntries,
  searchEntries,
  sortEntries,
} from "../src/thread-list.ts";
import type {
  Approval,
  Envelope,
  Question,
  StoredMessage,
  Task,
  ThreadSummary,
} from "../src/wire.ts";

const summary = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: "t1",
  root: "human",
  title: "Build it",
  messages: 1,
  lastAt: "2026-12-01T10:00:00.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  ...over,
});

const message = (
  thread: string,
  over: Partial<StoredMessage> = {},
  at = "2026-12-01T10:00:00.000Z",
): Row => ({
  type: "message",
  at,
  message: {
    id: `m-${thread}-${at}`,
    thread,
    from: "human",
    to: "architect",
    body: "go",
    kind: "tell",
    hops: 0,
    createdAt: at,
    status: "done",
    attempts: 0,
    ...over,
  } as StoredMessage,
});

const question = (thread: string, id = `q-${thread}`): Question => ({
  id,
  agent: "architect",
  thread,
  messageId: "m1",
  question: "Which one?",
  options: [],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
});

const approval = (thread: string, id = `a-${thread}`): Approval => ({
  id,
  agent: "architect",
  thread,
  messageId: "m1",
  action: "tool:Bash",
  args: {},
  key: id,
  rule: "bash/1",
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
});

const task = (id: string, thread: string): Task => ({
  id,
  agent: "builder",
  requestedBy: "human",
  thread,
  input: "do it",
  state: "working",
  costUsd: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

const envelope = (thread: string): Envelope => ({
  id: "m-live",
  thread,
  from: "human",
  to: "builder",
  kind: "tell",
  body: "go",
  hops: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
});

const stateWith = (over: Partial<UiState> = {}): UiState => ({
  ...initialState,
  ...over,
});

/** An entry for the pure list functions, with the fields they read. */
const entry = (
  thread: Partial<ThreadSummary>,
  over: Partial<Omit<ListEntry, "thread">> = {},
): ListEntry => ({
  thread: summary(thread),
  running: false,
  needsYou: 0,
  failed: false,
  agents: [],
  taskIds: [],
  startedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const ids = (entries: ListEntry[]) => entries.map((e) => e.thread.id);

describe("listEntries", () => {
  it("returns one entry per thread, in the order given", () => {
    const threads = [summary({ id: "b" }), summary({ id: "a" })];
    expect(ids(listEntries(stateWith(), threads))).toEqual(["b", "a"]);
  });

  it("is running when turns are active", () => {
    const [e] = listEntries(stateWith(), [summary({ active: 1 })]);
    expect(e?.running).toBe(true);
  });

  it("is running when agents are active", () => {
    const [e] = listEntries(stateWith(), [summary({ activeAgents: ["a"] })]);
    expect(e?.running).toBe(true);
  });

  it("is running when a live turn of the thread is thinking", () => {
    const state = stateWith({ thinking: { "m-live": envelope("t1") } });
    const [e] = listEntries(state, [summary()]);
    expect(e?.running).toBe(true);
  });

  it("is not running when only another thread is thinking", () => {
    const state = stateWith({ thinking: { "m-live": envelope("t2") } });
    const [e] = listEntries(state, [summary()]);
    expect(e?.running).toBe(false);
  });

  it("counts the open questions and approvals of the thread for needsYou", () => {
    const state = stateWith({
      questions: [question("t1"), question("t2", "q-other")],
      approvals: [approval("t1")],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.needsYou).toBe(2);
  });

  it("takes the larger of the summary's needsYou and the live count", () => {
    const state = stateWith({ questions: [question("t1")] });
    const [high] = listEntries(state, [summary({ needsYou: 3 })]);
    const [low] = listEntries(state, [summary({ needsYou: 0 })]);
    expect(high?.needsYou).toBe(3);
    expect(low?.needsYou).toBe(1);
  });

  it("is failed when the summary says so", () => {
    const [e] = listEntries(stateWith(), [summary({ failed: true })]);
    expect(e?.failed).toBe(true);
  });

  it("is failed when the last message failed", () => {
    const state = stateWith({
      rows: [message("t1", { status: "failed", lastError: "boom" })],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.failed).toBe(true);
  });

  it("is not failed when a later message went through", () => {
    const state = stateWith({
      rows: [
        message(
          "t1",
          { status: "failed", lastError: "boom" },
          "2026-12-01T10:00:00.000Z",
        ),
        message("t1", { status: "done" }, "2026-12-01T10:05:00.000Z"),
      ],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.failed).toBe(false);
  });

  it("is not failed when the last message was cancelled by the human", () => {
    const state = stateWith({
      rows: [
        message("t1", {
          status: "failed",
          lastError: "cancelled by the human",
        }),
      ],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.failed).toBe(false);
  });

  it("is not failed while running", () => {
    const state = stateWith({
      rows: [message("t1", { status: "failed", lastError: "boom" })],
    });
    const [e] = listEntries(state, [summary({ failed: true, active: 1 })]);
    expect(e?.failed).toBe(false);
  });

  it("lists the agents of the thread once: participants, active and last", () => {
    const state = stateWith({
      rows: [message("t1", { from: "human", to: "architect" })],
    });
    const [e] = listEntries(state, [
      summary({
        activeAgents: ["builder", "architect"],
        lastAgent: "builder",
      }),
    ]);
    expect([...(e?.agents ?? [])].sort()).toEqual(["architect", "builder"]);
  });

  it("does not list agents of another thread", () => {
    const state = stateWith({
      rows: [message("t2", { from: "human", to: "reviewer" })],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.agents).not.toContain("reviewer");
  });

  it("lists the ids of the tasks that run in the thread", () => {
    const state = stateWith({
      tasks: [task("t_aaaa1111", "t1"), task("t_bbbb2222", "t2")],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.taskIds).toEqual(["t_aaaa1111"]);
  });

  it("starts at the first message row of the thread", () => {
    const state = stateWith({
      rows: [
        message("t2", {}, "2026-11-30T08:00:00.000Z"),
        message("t1", {}, "2026-12-01T09:00:00.000Z"),
        message("t1", {}, "2026-12-01T10:00:00.000Z"),
      ],
    });
    const [e] = listEntries(state, [summary()]);
    expect(e?.startedAt).toBe("2026-12-01T09:00:00.000Z");
  });

  it("starts at the last activity when the thread has no message rows", () => {
    const [e] = listEntries(stateWith(), [
      summary({ lastAt: "2026-12-02T10:00:00.000Z" }),
    ]);
    expect(e?.startedAt).toBe("2026-12-02T10:00:00.000Z");
  });
});

describe("filterCounts", () => {
  it("counts all, running, needs you and failed", () => {
    const entries = [
      entry({ id: "a" }, { running: true }),
      entry({ id: "b" }, { needsYou: 2 }),
      entry({ id: "c" }, { needsYou: 1 }),
      entry({ id: "d" }, { failed: true }),
      entry({ id: "e" }),
    ];
    expect(filterCounts(entries)).toEqual({
      all: 5,
      running: 1,
      needs: 2,
      failed: 1,
    });
  });

  it("is all zero for no threads", () => {
    expect(filterCounts([])).toEqual({
      all: 0,
      running: 0,
      needs: 0,
      failed: 0,
    });
  });
});

describe("filterEntries", () => {
  const entries = [
    entry({ id: "run" }, { running: true }),
    entry({ id: "ask" }, { needsYou: 1 }),
    entry({ id: "bad" }, { failed: true }),
    entry({ id: "old" }),
  ];

  it("keeps everything for all", () => {
    expect(ids(filterEntries(entries, "all"))).toEqual([
      "run",
      "ask",
      "bad",
      "old",
    ]);
  });

  it("keeps the running ones", () => {
    expect(ids(filterEntries(entries, "running"))).toEqual(["run"]);
  });

  it("keeps the ones that need the human", () => {
    expect(ids(filterEntries(entries, "needs"))).toEqual(["ask"]);
  });

  it("keeps the failed ones", () => {
    expect(ids(filterEntries(entries, "failed"))).toEqual(["bad"]);
  });
});

describe("searchEntries", () => {
  const entries = [
    entry(
      { id: "t_one", title: "**Build** the Parser" },
      { agents: ["builder"] },
    ),
    entry(
      { id: "t_two", title: "Pick a database" },
      { agents: ["researcher"], taskIds: ["t_ab12cd34"] },
    ),
  ];

  it("returns everything for a blank query", () => {
    expect(ids(searchEntries(entries, ""))).toEqual(["t_one", "t_two"]);
    expect(ids(searchEntries(entries, "   "))).toEqual(["t_one", "t_two"]);
  });

  it("matches the plain title, ignoring case", () => {
    expect(ids(searchEntries(entries, "build the PARSER"))).toEqual(["t_one"]);
  });

  it("does not match markdown marks of the title", () => {
    expect(ids(searchEntries(entries, "**"))).toEqual([]);
  });

  it("trims the query", () => {
    expect(ids(searchEntries(entries, "  database "))).toEqual(["t_two"]);
  });

  it("matches the thread id", () => {
    expect(ids(searchEntries(entries, "T_TWO"))).toEqual(["t_two"]);
  });

  it("keeps only the threads an agent took part in", () => {
    expect(ids(searchEntries(entries, "builder"))).toEqual(["t_one"]);
    expect(ids(searchEntries(entries, "RESEARCH"))).toEqual(["t_two"]);
  });

  it("matches a task id", () => {
    expect(ids(searchEntries(entries, "t_ab12cd34"))).toEqual(["t_two"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(searchEntries(entries, "zzz")).toEqual([]);
  });
});

describe("sortEntries", () => {
  it("sorts by latest activity, newest first", () => {
    const entries = [
      entry({ id: "old", lastAt: "2026-12-01T10:00:00.000Z" }),
      entry({ id: "new", lastAt: "2026-12-03T10:00:00.000Z" }),
      entry({ id: "mid", lastAt: "2026-12-02T10:00:00.000Z" }),
    ];
    expect(ids(sortEntries(entries, "latest"))).toEqual(["new", "mid", "old"]);
  });

  it("sorts by cost, highest first, an unknown cost counting as zero", () => {
    const entries = [
      entry({ id: "none" }),
      entry({ id: "cheap", costUsd: 0.5 }),
      entry({ id: "dear", costUsd: 3 }),
    ];
    expect(ids(sortEntries(entries, "cost"))).toEqual([
      "dear",
      "cheap",
      "none",
    ]);
  });

  it("breaks cost ties by latest activity", () => {
    const entries = [
      entry({ id: "older", costUsd: 1, lastAt: "2026-12-01T10:00:00.000Z" }),
      entry({ id: "newer", costUsd: 1, lastAt: "2026-12-02T10:00:00.000Z" }),
      entry({ id: "free-new", lastAt: "2026-12-05T10:00:00.000Z" }),
      entry({ id: "free-old", costUsd: 0, lastAt: "2026-12-04T10:00:00.000Z" }),
    ];
    expect(ids(sortEntries(entries, "cost"))).toEqual([
      "newer",
      "older",
      "free-new",
      "free-old",
    ]);
  });

  it("sorts by start, newest first, from the entry's startedAt", () => {
    const entries = [
      entry(
        { id: "a", lastAt: "2026-12-09T10:00:00.000Z" },
        { startedAt: "2026-12-01T10:00:00.000Z" },
      ),
      entry(
        { id: "b", lastAt: "2026-12-02T10:00:00.000Z" },
        { startedAt: "2026-12-05T10:00:00.000Z" },
      ),
    ];
    expect(ids(sortEntries(entries, "started"))).toEqual(["b", "a"]);
  });

  it("returns a new array and leaves the input as it was", () => {
    const entries = [
      entry({ id: "old", lastAt: "2026-12-01T10:00:00.000Z" }),
      entry({ id: "new", lastAt: "2026-12-03T10:00:00.000Z" }),
    ];
    const sorted = sortEntries(entries, "latest");
    expect(sorted).not.toBe(entries);
    expect(ids(entries)).toEqual(["old", "new"]);
  });
});

describe("groupEntries", () => {
  it("groups into needs you, running and earlier, in that order", () => {
    const entries = [
      entry({ id: "old" }),
      entry({ id: "run" }, { running: true }),
      entry({ id: "ask" }, { needsYou: 1 }),
    ];
    const groups = groupEntries(entries);
    expect(groups.map((g) => [g.key, g.label, ids(g.entries)])).toEqual([
      ["needs", "Needs you", ["ask"]],
      ["running", "Running", ["run"]],
      ["earlier", "Earlier", ["old"]],
    ]);
  });

  it("leaves out empty groups", () => {
    const groups = groupEntries([entry({ id: "old" })]);
    expect(groups.map((g) => g.key)).toEqual(["earlier"]);
    expect(groupEntries([])).toEqual([]);
  });

  it("puts a running thread that needs you under needs you", () => {
    const groups = groupEntries([
      entry({ id: "both" }, { running: true, needsYou: 1 }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["needs"]);
  });

  it("puts failed threads under earlier", () => {
    const groups = groupEntries([entry({ id: "bad" }, { failed: true })]);
    expect(groups.map((g) => g.key)).toEqual(["earlier"]);
  });

  it("keeps the order inside a group", () => {
    const groups = groupEntries([
      entry({ id: "c" }),
      entry({ id: "a" }),
      entry({ id: "b" }),
    ]);
    expect(ids(groups[0]?.entries ?? [])).toEqual(["c", "a", "b"]);
  });
});
