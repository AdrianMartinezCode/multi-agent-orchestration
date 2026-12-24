// The reaction dry run (ADR 0172, B5): what the reader would rate in past
// transcripts, without writing anything. The reader is always a fake.
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UsageError } from "../../src/adapters/cli/commands.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";
import {
  dryRunCommand,
  FEEDBACK_CLI,
} from "../../src/features/feedback/adapters/cli.ts";
import {
  type DryRunReport,
  type DryRunTranscript,
  dryRun,
  reportLines,
} from "../../src/features/feedback/app/dry-run.ts";
import type {
  ReactionReader,
  ReaderInput,
  ReaderOutput,
} from "../../src/features/feedback/ports/reader.ts";
import { main } from "../../src/main/cli-main.ts";
import type { Task } from "../../src/ports/store/task.ts";

const T_END = "2026-03-01T10:00:00.000Z";
const T_AFTER = "2026-03-01T10:05:00.000Z";
const T_BEFORE = "2026-03-01T09:55:00.000Z";
const TEXT = "fine, merged; next time keep the changelog short";

/** A reader that records its inputs and answers with `answer`. */
function fakeReader(
  answer: (input: ReaderInput) => ReaderOutput | Promise<ReaderOutput>,
) {
  const calls: ReaderInput[] = [];
  const reader: ReactionReader = {
    async read(input) {
      calls.push(input);
      return answer(input);
    },
  };
  return { calls, reader };
}

const none: ReaderOutput = {
  reading: { task: null, rating: "none", lesson: null, quote: null },
  costUsd: 0.002,
};

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    agent: "writer",
    requestedBy: "external:term",
    thread: `task:${id}`,
    input: "Draft the intro.",
    state: "completed",
    result: "The draft.",
    costUsd: 0,
    createdAt: T_BEFORE,
    updatedAt: T_END,
    ...over,
  };
}

const message = (uuid: string, at: string, text = TEXT) => ({
  uuid,
  at,
  prevAt: null,
  text,
});

describe("dryRun", () => {
  const tasks = new Map([["t_a", task("t_a")]]);
  const taskOf = (id: string) => tasks.get(id) ?? null;

  it("makes one call and one line per message that has candidates", async () => {
    const { calls, reader } = fakeReader(() => ({
      reading: {
        task: "t_a",
        rating: "good",
        lesson: "keep the changelog short",
        quote: "fine, merged",
      },
      costUsd: 0.003,
    }));
    const report = await dryRun({ taskOf, reader, model: "haiku" }, [
      {
        tasks: ["t_a"],
        messages: [
          message("u1", T_AFTER),
          message("u2", T_BEFORE, "an earlier one"),
          message("u3", "2026-03-01T10:10:00.000Z", "thanks"),
        ],
      },
    ]);
    expect(calls.map((c) => c.text)).toEqual([TEXT, "thanks"]);
    expect(calls[0]?.candidates).toEqual([
      { id: "t_a", request: "Draft the intro.", result: "The draft." },
    ]);
    expect(report.lines).toEqual([
      {
        task: "t_a",
        rating: "good",
        quote: "fine, merged",
        lesson: "keep the changelog short",
        costUsd: 0.003,
      },
      {
        task: "t_a",
        rating: "good",
        quote: "fine, merged",
        lesson: "keep the changelog short",
        costUsd: 0.003,
      },
    ]);
  });

  it("passes the model to the reader", async () => {
    const { calls, reader } = fakeReader(() => none);
    await dryRun({ taskOf, reader, model: "sonnet" }, [
      { tasks: ["t_a"], messages: [message("u1", T_AFTER)] },
    ]);
    expect(calls.map((c) => c.model)).toEqual(["sonnet"]);
  });

  describe("makes no call and no line for a message with no candidate", () => {
    const cases: [string, Map<string, Task>, string[]][] = [
      [
        "the task ended after the message",
        new Map([
          ["t_a", task("t_a", { updatedAt: "2026-03-01T10:30:00.000Z" })],
        ]),
        ["t_a"],
      ],
      [
        "the task is not final",
        new Map([["t_a", task("t_a", { state: "working" })]]),
        ["t_a"],
      ],
      ["the task id is unknown", new Map(), ["t_gone"]],
      ["the transcript lists no task", new Map([["t_a", task("t_a")]]), []],
    ];
    it.each(cases)("when %s", async (_name, known, listed) => {
      const { calls, reader } = fakeReader(() => none);
      const report = await dryRun(
        { taskOf: (id) => known.get(id) ?? null, reader, model: "haiku" },
        [{ tasks: listed, messages: [message("u1", T_AFTER)] }],
      );
      expect(calls).toEqual([]);
      expect(report.lines).toEqual([]);
      expect(report.totalCostUsd).toBe(0);
      expect(report.meanCostUsd).toBeNull();
    });
  });

  it("reads each transcript against its own tasks", async () => {
    const { calls, reader } = fakeReader(() => none);
    const transcripts: DryRunTranscript[] = [
      { tasks: ["t_a"], messages: [message("u1", T_AFTER)] },
      { tasks: [], messages: [message("u2", T_AFTER, "another")] },
      { tasks: ["t_a"], messages: [message("u3", T_AFTER, "a third")] },
    ];
    const report = await dryRun(
      { taskOf, reader, model: "haiku" },
      transcripts,
    );
    expect(calls.map((c) => c.text)).toEqual([TEXT, "a third"]);
    expect(report.lines).toHaveLength(2);
  });

  it("rates a line unread when the reader gave no reading", async () => {
    const { reader } = fakeReader(() => ({ reading: null, costUsd: null }));
    const report = await dryRun({ taskOf, reader, model: "haiku" }, [
      { tasks: ["t_a"], messages: [message("u1", T_AFTER)] },
    ]);
    expect(report.lines).toEqual([
      {
        task: null,
        rating: "unread",
        quote: null,
        lesson: null,
        costUsd: null,
      },
    ]);
    expect(report.ratings.unread).toBe(1);
  });

  it("sums the costs that are known, means them over the calls and counts the ratings", async () => {
    const answers: ReaderOutput[] = [
      {
        reading: { task: "t_a", rating: "good", lesson: null, quote: "fine" },
        costUsd: 0.5,
      },
      { reading: null, costUsd: null },
      none,
      {
        reading: { task: "t_a", rating: "bad", lesson: "no", quote: "no" },
        costUsd: 0.25,
      },
      {
        reading: { task: "t_a", rating: "good", lesson: null, quote: "ok" },
        costUsd: 0,
      },
    ];
    const { reader } = fakeReader(() => answers.shift() as ReaderOutput);
    const report = await dryRun({ taskOf, reader, model: "haiku" }, [
      {
        tasks: ["t_a"],
        messages: ["u1", "u2", "u3", "u4", "u5"].map((u) =>
          message(u, T_AFTER, `message ${u}`),
        ),
      },
    ]);
    expect(report.lines).toHaveLength(5);
    expect(report.totalCostUsd).toBeCloseTo(0.752, 10);
    expect(report.meanCostUsd).toBeCloseTo(0.1504, 10);
    expect(report.ratings).toEqual({
      good: 2,
      mixed: 0,
      bad: 1,
      none: 1,
      unread: 1,
    });
  });

  it("reports no cost, no mean and zero ratings when nothing was read", async () => {
    const { reader } = fakeReader(() => none);
    const report = await dryRun({ taskOf, reader, model: "haiku" }, []);
    expect(report).toEqual({
      lines: [],
      totalCostUsd: 0,
      meanCostUsd: null,
      ratings: { good: 0, mixed: 0, bad: 0, none: 0, unread: 0 },
    });
  });

  it("calls the reader one after the other", async () => {
    let running = 0;
    let most = 0;
    const { calls, reader } = fakeReader(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return none;
    });
    await dryRun({ taskOf, reader, model: "haiku" }, [
      {
        tasks: ["t_a"],
        messages: ["u1", "u2", "u3"].map((u) => message(u, T_AFTER, u)),
      },
      { tasks: ["t_a"], messages: [message("u4", T_AFTER, "u4")] },
    ]);
    expect(calls.map((c) => c.text)).toEqual(["u1", "u2", "u3", "u4"]);
    expect(most).toBe(1);
  });
});

describe("reportLines", () => {
  const ratings = { good: 0, mixed: 0, bad: 0, none: 0, unread: 0 };

  it("writes a rated line with the task, rating, quote, lesson and cost", () => {
    const report: DryRunReport = {
      lines: [
        {
          task: "t_a",
          rating: "good",
          quote: 'said "fine"',
          lesson: "keep the changelog short",
          costUsd: 0.0021,
        },
      ],
      totalCostUsd: 0.0021,
      meanCostUsd: 0.0021,
      ratings: { ...ratings, good: 1 },
    };
    expect(reportLines(report)).toEqual([
      `t_a  good  "said \\"fine\\""  "keep the changelog short"  $0.0021`,
      "calls 1  total $0.0021  mean $0.0021",
      "ratings good 1  mixed 0  bad 0  none 0  unread 0",
    ]);
  });

  it("writes a dash for what a none line lacks", () => {
    const report: DryRunReport = {
      lines: [
        {
          task: null,
          rating: "none",
          quote: null,
          lesson: null,
          costUsd: 0.002,
        },
      ],
      totalCostUsd: 0.002,
      meanCostUsd: 0.002,
      ratings: { ...ratings, none: 1 },
    };
    expect(reportLines(report)[0]).toBe("-  none  -  -  $0.0020");
  });

  it("writes an unread line with a dash for the unknown cost", () => {
    const report: DryRunReport = {
      lines: [
        {
          task: null,
          rating: "unread",
          quote: null,
          lesson: null,
          costUsd: null,
        },
      ],
      totalCostUsd: 0,
      meanCostUsd: 0,
      ratings: { ...ratings, unread: 1 },
    };
    expect(reportLines(report)).toEqual([
      "-  unread  -  -  $-",
      "calls 1  total $0.0000  mean $0.0000",
      "ratings good 0  mixed 0  bad 0  none 0  unread 1",
    ]);
  });

  it("ends with a totals line with a dash for the mean when there were no calls", () => {
    expect(
      reportLines({ lines: [], totalCostUsd: 0, meanCostUsd: null, ratings }),
    ).toEqual([
      "calls 0  total $0.0000  mean $-",
      "ratings good 0  mixed 0  bad 0  none 0  unread 0",
    ]);
  });
});

describe("pnpm cli feedback reactions dry-run", () => {
  let dir: string;
  let dbPath: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "dry-run-test-"));
    dbPath = join(dir, "agents.db");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A migrated DB holding t_1, finished at T_END, closed again. */
  function fixtureDb() {
    const store = new SqliteStore(dbPath);
    store.tasks.create({
      id: "t_1",
      agent: "writer",
      requestedBy: "external:term",
      input: "Draft the intro.",
    });
    store.tasks.setState("t_1", "working");
    store.tasks.setState("t_1", "completed", { result: "The draft." });
    const db = new Database(dbPath);
    db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(
      T_END,
      "t_1",
    );
    db.close();
    store.close();
  }

  const createdTask = [
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "c1",
            name: "mcp__agentbus__create_task",
            input: { agent: "writer" },
          },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "c1",
            content: [{ type: "text", text: '{"task_id":"t_1"}' }],
          },
        ],
      },
    }),
  ];
  const entry = (uuid: string, timestamp: string, extra: object = {}) =>
    JSON.stringify({
      type: "user",
      uuid,
      timestamp,
      message: { role: "user", content: TEXT },
      ...extra,
    });
  const toolResult = JSON.stringify({
    type: "user",
    uuid: "u-tool",
    timestamp: T_AFTER,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "x", content: "done" }],
    },
  });

  function transcript(lines: string[], name = "session.jsonl") {
    const path = join(dir, name);
    writeFileSync(path, `${lines.join("\n")}\n`);
    return path;
  }

  const rated: ReaderOutput = {
    reading: {
      task: "t_1",
      rating: "good",
      lesson: "keep the changelog short",
      quote: "fine, merged",
    },
    costUsd: 0.0021,
  };

  function io(reader: ReactionReader, extra: { model?: string } = {}) {
    const out: string[] = [];
    return {
      out,
      io: { db: dbPath, out: (l: string) => out.push(l), reader, ...extra },
    };
  }

  it("prints one line per call and the two total lines, and leaves the DB as it was", async () => {
    fixtureDb();
    const path = transcript([
      ...createdTask,
      entry("u-meta", T_AFTER, { isMeta: true }),
      toolResult,
      entry("u-typed", T_AFTER),
    ]);
    const before = readFileSync(dbPath);
    const mtime = statSync(dbPath).mtimeMs;
    const { calls, reader } = fakeReader(() => rated);
    const run = io(reader);

    await dryRunCommand([path], run.io);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ text: TEXT, model: "haiku" });
    expect(calls[0]?.candidates.map((c) => c.id)).toEqual(["t_1"]);
    expect(run.out).toEqual([
      `t_1  good  "fine, merged"  "keep the changelog short"  $0.0021`,
      "calls 1  total $0.0021  mean $0.0021",
      "ratings good 1  mixed 0  bad 0  none 0  unread 0",
    ]);

    expect(readFileSync(dbPath).equals(before)).toBe(true);
    expect(statSync(dbPath).mtimeMs).toBe(mtime);
    const db = new Database(dbPath, { readonly: true });
    const reads = db.prepare("SELECT count(*) AS n FROM reaction_reads").get();
    const feedback = db.prepare("SELECT count(*) AS n FROM feedback").get();
    db.close();
    expect(reads).toEqual({ n: 0 });
    expect(feedback).toEqual({ n: 0 });
  });

  it("passes the model it is given to the reader", async () => {
    fixtureDb();
    const path = transcript([...createdTask, entry("u-typed", T_AFTER)]);
    const { calls, reader } = fakeReader(() => none);
    await dryRunCommand([path], io(reader, { model: "sonnet" }).io);
    expect(calls.map((c) => c.model)).toEqual(["sonnet"]);
  });

  it("makes no call and prints only the two total lines when no message was typed", async () => {
    fixtureDb();
    const path = transcript([
      ...createdTask,
      entry("u-meta", T_AFTER, { isMeta: true }),
      toolResult,
    ]);
    const { calls, reader } = fakeReader(() => rated);
    const run = io(reader);
    await dryRunCommand([path], run.io);
    expect(calls).toEqual([]);
    expect(run.out).toEqual([
      "calls 0  total $0.0000  mean $-",
      "ratings good 0  mixed 0  bad 0  none 0  unread 0",
    ]);
  });

  it("is a usage error with no transcript", async () => {
    fixtureDb();
    const { reader } = fakeReader(() => none);
    await expect(dryRunCommand([], io(reader).io)).rejects.toBeInstanceOf(
      UsageError,
    );
  });

  it("is a usage error for a model other than haiku or sonnet", async () => {
    fixtureDb();
    const path = transcript([...createdTask, entry("u-typed", T_AFTER)]);
    const { calls, reader } = fakeReader(() => none);
    await expect(
      dryRunCommand([path], io(reader, { model: "opus" }).io),
    ).rejects.toBeInstanceOf(UsageError);
    expect(calls).toEqual([]);
  });

  it("fails on a missing DB file and does not create it", async () => {
    const path = transcript([...createdTask, entry("u-typed", T_AFTER)]);
    const { calls, reader } = fakeReader(() => none);
    await expect(dryRunCommand([path], io(reader).io)).rejects.toThrow();
    expect(existsSync(dbPath)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("runs from pnpm cli without opening a store, so a missing DB stays missing", async () => {
    const path = transcript([...createdTask, entry("u-typed", T_AFTER)]);
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
    };
    const argv = (...rest: string[]) => [
      "--db",
      dbPath,
      "feedback",
      "reactions",
      "dry-run",
      ...rest,
    ];
    expect(await main(argv(), io)).toBe(2);
    expect(await main(argv(path), io)).toBe(1);
    expect(await main(argv(path, "--model", "opus"), io)).toBe(2);
    expect(existsSync(dbPath)).toBe(false);
    expect(err.join("\n")).toMatch(/--model must be one of/);
  });

  it("is named in the usage text of feedback", () => {
    expect(FEEDBACK_CLI.usage).toContain("reactions dry-run");
  });
});
