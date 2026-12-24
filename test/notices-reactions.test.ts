import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  offsetFile,
  waitNoticesCommand,
} from "../src/adapters/cli/notices-command.ts";
import {
  humanMessages,
  reactionsFile,
  readReactionState,
  writeReactionState,
} from "../src/adapters/cli/transcript-reactions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { subscribe } from "../src/core/app/notices.ts";
import type { Subscriber } from "../src/ports/store/subscription.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const SHARED: Subscriber = { caller: "external:term", session: "" };
const T0 = "2026-03-01T10:00:00.000Z";
const T1 = "2026-03-01T10:05:00.000Z";
const T2 = "2026-03-01T10:10:00.000Z";
const URL = "http://127.0.0.1:7777/external/reactions";

let h: Harness;
let app: Hono;
let token: string;

beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [], writer: [[text("Drafted.")]] });
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    taskPollMs: 10,
    ...prolog(agentsDir),
  });
  token = h.store.externals.add("term").token;
  mkdirSync(join(h.root, "data", "externals"), { recursive: true });
  writeFileSync(join(h.root, "data", "externals", "term.token"), `${token}\n`);
});
afterEach(() => h.cleanup());

/** A tool call, then its result, as Claude Code writes them. */
function call(id: string, name: string, input: object, result: string) {
  return [
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name, input }] },
    }),
    JSON.stringify({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: [{ type: "text", text: result }],
          },
        ],
      },
    }),
  ];
}

const created = (id: string, taskId: string) =>
  call(
    id,
    "mcp__agentbus__create_task",
    { agent: "writer" },
    `{"task_id":"${taskId}"}`,
  );

/** An entry the human typed, with fields a test can override. */
const typed = (
  uuid: string,
  timestamp: string,
  content: unknown,
  extra: object = {},
) =>
  JSON.stringify({
    type: "user",
    uuid,
    timestamp,
    message: { role: "user", content },
    ...extra,
  });

describe("the human's own messages in transcript lines (ADR 0172)", () => {
  const lines = [
    typed("u-tool", T0, [
      { type: "tool_result", tool_use_id: "x", content: "done" },
    ]),
    typed("u-meta", T0, "meta note", { isMeta: true }),
    typed("u-side", T0, "side note", { isSidechain: true }),
    typed("u-result", T0, "tool echo", { toolUseResult: { ok: true } }),
    typed("u-compact", T0, "summary of the past", { isCompactSummary: true }),
    typed("u-visible", T0, "shown only", { isVisibleInTranscriptOnly: true }),
    typed("u-rem", T0, "<system-reminder>invented reminder</system-reminder>"),
    typed("u-hook", T0, "Stop hook feedback: invented hook text"),
    typed("u-cmd", T0, "<command-name>/clear</command-name>"),
    typed("u-local", T0, "<local-command-stdout>ok</local-command-stdout>"),
    typed("u-int", T0, "[Request interrupted by user]"),
    typed("u-bash-in", T0, "<bash-input>ls -la</bash-input>"),
    typed("u-bash-out", T0, "<bash-stdout>total 0</bash-stdout>"),
    typed("u-bash-err", T0, "<bash-stderr>ls: nope</bash-stderr>"),
    JSON.stringify({
      type: "assistant",
      uuid: "a-1",
      timestamp: T0,
      message: { content: [{ type: "text", text: "Here is the draft." }] },
    }),
    "not json",
    typed("u-a", T1, "  Looks fine, thanks.  "),
    typed("u-b", T2, [
      {
        type: "text",
        text: "<system-reminder>invented reminder</system-reminder>\nPlease shorten the intro.",
      },
    ]),
  ];

  it("keeps only what the human typed, with uuid, time, text and the time of the message before", () => {
    expect(humanMessages(lines, T0)).toEqual([
      { uuid: "u-a", at: T1, text: "Looks fine, thanks.", prevAt: T0 },
      { uuid: "u-b", at: T2, text: "Please shorten the intro.", prevAt: T1 },
    ]);
  });

  it("gives the first message no earlier time by default", () => {
    expect(humanMessages(lines).map((m) => m.prevAt)).toEqual([null, T1]);
  });

  it("cuts a long message to 1000 characters", () => {
    const long = "x".repeat(1500);
    const [m] = humanMessages([typed("u-long", T1, long)]);
    expect(m?.text).toBe("x".repeat(1000));
  });
});

describe("the reaction state of a session (ADR 0172)", () => {
  it("lives next to the offset file", () => {
    expect(reactionsFile("sess-a")).toBe(
      join("data", "notices", "sess-a.reactions.json"),
    );
  });

  it("is empty when the file is missing or unreadable", () => {
    const empty = { tasks: [], lastHumanAt: null };
    expect(readReactionState(h.root, "sess-a")).toEqual(empty);
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    writeFileSync(join(h.root, reactionsFile("sess-a")), "{ not json");
    expect(readReactionState(h.root, "sess-a")).toEqual(empty);
  });

  it("is written into a folder it creates, and read back", () => {
    const state = { tasks: ["t_1", "t_2"], lastHumanAt: T1 };
    writeReactionState(h.root, "sess-a", state);
    expect(readReactionState(h.root, "sess-a")).toEqual(state);
  });
});

describe("the Stop hook sends the human's messages (ADR 0172)", () => {
  type Sent = { url: string; init: RequestInit };

  /** The real app answers everything but the reactions route, which is faked. */
  function wrapped(reply?: (init: RequestInit) => Promise<Response>) {
    const sent: Sent[] = [];
    const fetchFn = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      if (String(url).endsWith("/external/reactions")) {
        sent.push({ url: String(url), init: init as RequestInit });
        return reply
          ? reply(init as RequestInit)
          : new Response("{}", { status: 202 });
      }
      return app.request(String(url), init as RequestInit);
    }) as typeof fetch;
    return { sent, fetch: fetchFn };
  }

  const transcript = () => join(h.root, "session.jsonl");
  const write = (lines: string[]) =>
    writeFileSync(transcript(), `${lines.join("\n")}\n`);

  const run = (
    fetchFn: typeof fetch,
    io: { deadlineMs?: number; reactionTimeoutMs?: number } = {},
    errs: string[] = [],
  ) =>
    waitNoticesCommand("term", 7777, {
      err: (t) => errs.push(t),
      fetch: fetchFn,
      root: h.root,
      deadlineMs: 0,
      stdin: JSON.stringify({
        session_id: "sess-a",
        transcript_path: transcript(),
      }),
      ...io,
    });

  const body = (s: Sent) => JSON.parse(String(s.init.body));
  const stateOf = (session = "sess-a") =>
    JSON.parse(readFileSync(join(h.root, reactionsFile(session)), "utf8"));

  it("posts the tasks created and the typed message once, and keeps the state", async () => {
    write([...created("c1", "t_1"), typed("u-1", T1, "Looks fine, thanks.")]);
    const fake = wrapped();
    await run(fake.fetch);

    expect(fake.sent).toHaveLength(1);
    const [req] = fake.sent as [Sent];
    expect(req.url).toBe(URL);
    expect(req.init.method).toBe("POST");
    expect(req.init.headers).toMatchObject({
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    });
    expect(req.init.signal).toBeInstanceOf(AbortSignal);
    expect(body(req)).toEqual({
      session: "sess-a",
      tasks: ["t_1"],
      messages: [{ uuid: "u-1", at: T1, text: "Looks fine, thanks." }],
    });
    expect(stateOf()).toEqual({ tasks: ["t_1"], lastHumanAt: T1 });

    await run(fake.fetch);
    expect(fake.sent).toHaveLength(1);
  });

  it("carries the tasks and the time of the last message over from the state file", async () => {
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    writeFileSync(
      join(h.root, reactionsFile("sess-a")),
      JSON.stringify({ tasks: ["t_0"], lastHumanAt: T0 }),
    );
    write([typed("u-1", T1, "Looks fine, thanks.")]);
    const fake = wrapped();
    await run(fake.fetch);

    expect(fake.sent).toHaveLength(1);
    expect(body(fake.sent[0] as Sent)).toEqual({
      session: "sess-a",
      tasks: ["t_0"],
      messages: [
        { uuid: "u-1", at: T1, text: "Looks fine, thanks.", prevAt: T0 },
      ],
    });
  });

  it("keeps the last 20 tasks only", async () => {
    const old = Array.from({ length: 19 }, (_, i) => `t_old${i + 1}`);
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    writeFileSync(
      join(h.root, reactionsFile("sess-a")),
      JSON.stringify({ tasks: old, lastHumanAt: T0 }),
    );
    write([
      ...created("c1", "t_a"),
      ...created("c2", "t_b"),
      ...created("c3", "t_c"),
      typed("u-1", T1, "Looks fine, thanks."),
    ]);
    const fake = wrapped();
    await run(fake.fetch);

    const last20 = [...old, "t_a", "t_b", "t_c"].slice(-20);
    expect(last20).toHaveLength(20);
    expect(stateOf().tasks).toEqual(last20);
    expect(body(fake.sent[0] as Sent).tasks).toEqual(last20);
  });

  it("sends nothing when the chunk has no typed message", async () => {
    write(created("c1", "t_1"));
    const fake = wrapped();
    await run(fake.fetch);
    expect(fake.sent).toEqual([]);
  });

  it("sends nothing when no task is known", async () => {
    write([typed("u-1", T1, "Looks fine, thanks.")]);
    const fake = wrapped();
    await run(fake.fetch);
    expect(fake.sent).toEqual([]);
  });

  it("sends only the messages after the stored offset", async () => {
    const old = typed("u-old", T0, "An older message.");
    write([old, ...created("c1", "t_1"), typed("u-new", T1, "A newer one.")]);
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    writeFileSync(
      join(h.root, offsetFile("sess-a")),
      `${Buffer.byteLength(`${old}\n`)}\n`,
    );
    const fake = wrapped();
    await run(fake.fetch);

    expect(fake.sent).toHaveLength(1);
    expect(
      body(fake.sent[0] as Sent).messages.map((m: { uuid: string }) => m.uuid),
    ).toEqual(["u-new"]);
  });

  it("sends the newest 5 messages at most", async () => {
    const stamp = (i: number) => `2026-03-01T10:0${i}:00.000Z`;
    write([
      ...created("c1", "t_1"),
      ...[1, 2, 3, 4, 5, 6, 7].map((i) =>
        typed(`u-${i}`, stamp(i), `Message ${i}.`),
      ),
    ]);
    const fake = wrapped();
    await run(fake.fetch);

    expect(fake.sent).toHaveLength(1);
    expect(
      body(fake.sent[0] as Sent).messages.map((m: { uuid: string }) => m.uuid),
    ).toEqual(["u-3", "u-4", "u-5", "u-6", "u-7"]);
    expect(stateOf().lastHumanAt).toBe(stamp(7));
  });

  describe("a failing reactions request changes nothing", () => {
    const failures: [string, (init: RequestInit) => Promise<Response>][] = [
      [
        "throws",
        async () => {
          throw new Error("connection refused");
        },
      ],
      ["answers 500", async () => new Response("boom", { status: 500 })],
      [
        "never answers",
        (init) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          }),
      ],
    ];

    describe.each(failures)("when it %s", (_, reply) => {
      it("still wakes the session with the notice and stores the offset", async () => {
        h.store.tasks.create({
          id: "t_1",
          agent: "writer",
          requestedBy: "external:term",
          input: "Draft.",
        });
        subscribe(h.store, SHARED, "task:t_1");
        h.store.tasks.setState("t_1", "working");
        h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });
        const lines = [
          ...created("c1", "t_1"),
          typed("u-1", T1, "Looks fine, thanks."),
        ];
        write(lines);
        const fake = wrapped(reply);
        const errs: string[] = [];
        const code = await run(
          fake.fetch,
          { deadlineMs: 5000, reactionTimeoutMs: 50 },
          errs,
        );

        expect(fake.sent).toHaveLength(1);
        expect(code).toBe(2);
        expect(errs).toHaveLength(1);
        expect(errs[0]).toMatch(/input-required: "Tone\?"/);
        expect(
          readFileSync(join(h.root, offsetFile("sess-a")), "utf8").trim(),
        ).toBe(String(Buffer.byteLength(`${lines.join("\n")}\n`)));
      });

      it("still ends with 0 and no output when there is no notice", async () => {
        const lines = [
          ...created("c1", "t_1"),
          typed("u-1", T1, "Looks fine, thanks."),
        ];
        write(lines);
        const fake = wrapped(reply);
        const errs: string[] = [];
        const code = await run(fake.fetch, { reactionTimeoutMs: 50 }, errs);

        expect(fake.sent).toHaveLength(1);
        expect(code).toBe(0);
        expect(errs).toEqual([]);
        expect(
          readFileSync(join(h.root, offsetFile("sess-a")), "utf8").trim(),
        ).toBe(String(Buffer.byteLength(`${lines.join("\n")}\n`)));
      });
    });
  });
});
