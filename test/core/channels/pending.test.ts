import { describe, expect, it } from "vitest";
import type { ChannelMessage } from "../../../src/features/channels/domain/model/channel-message.ts";
import { stepText } from "../../../src/features/channels/domain/model/channel-text.ts";
import {
  nextStep,
  type Reader,
  type ReadState,
  type StepAt,
} from "../../../src/features/channels/domain/model/pending.ts";

const CHANNEL = "task:t_owner";
const SINCE = "2027-01-02T10:00:00.000Z";
const OLD = "2027-01-02T09:00:00.000Z";

const message = (
  seq: number,
  over: Partial<ChannelMessage> = {},
): ChannelMessage => ({
  id: `m${seq}`,
  channelId: CHANNEL,
  seq,
  replyTo: null,
  authorTaskId: "t_other",
  authorAgent: "tester",
  text: `post ${seq}`,
  tainted: false,
  createdAt: "2027-01-02T11:00:00.000Z",
  ...over,
});

const posts = (count: number, over: Partial<ChannelMessage> = {}) =>
  Array.from({ length: count }, (_, i) => message(i + 1, over));

const reader = (over: Partial<Reader> = {}): Reader => ({
  taskId: "t_me",
  agent: "builder",
  ownsChannel: false,
  since: SINCE,
  firstOfAgent: false,
  ...over,
});

const at = (over: Partial<StepAt> = {}): StepAt => ({
  context: "c1",
  turn: "u1",
  toolCall: 0,
  ...over,
});

const state = (over: Partial<ReadState> = {}): ReadState => ({
  context: "c1",
  given: 0,
  before: 0,
  shown: 0,
  replies: 0,
  repliesRead: 0,
  delivery: null,
  line: null,
  ...over,
});

const own = { authorTaskId: "t_me", authorAgent: "builder" };

describe("nextStep: mentions", () => {
  it.each(["@builder", "@all", "@t_me"])(
    "gives all pending messages in full when one mentions the reader with %s",
    (mention) => {
      const messages = [message(1), message(2, { text: `see ${mention}` })];
      expect(nextStep(reader(), at(), null, messages)).toMatchObject({
        addition: { kind: "full", messages },
        read: { context: "c1", given: 2, delivery: null },
      });
    },
  );

  it("takes @lead as a mention only for the owner of the channel", () => {
    const messages = [message(1, { text: "@lead look" })];
    const owner = nextStep(reader({ ownsChannel: true }), at(), null, messages);
    expect(owner?.addition.kind).toBe("full");
    expect(nextStep(reader(), at(), null, messages)?.addition.kind).toBe(
      "line",
    );
  });

  it("gives a reply that mentions the reader in full", () => {
    const post = message(1, own);
    const reply = message(2, { replyTo: "m1", text: "@builder yes" });
    expect(nextStep(reader(), at(), null, [post, reply])?.addition).toEqual({
      kind: "full",
      messages: [reply],
    });
  });

  it("gives a mention in full inside a turn right after a pending line", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 0 } });
    const messages = [message(1), message(2, { text: "@builder" })];
    expect(
      nextStep(reader(), at({ toolCall: 1 }), read, messages)?.addition,
    ).toEqual({ kind: "full", messages });
  });

  it("gives a message in full only once", () => {
    const messages = [message(1, { text: "@builder" })];
    const first = nextStep(reader(), at(), null, messages);
    expect(
      nextStep(reader(), at({ turn: "u2" }), first?.read ?? null, messages),
    ).toBeNull();
  });
});

describe("nextStep: pending line", () => {
  it("adds nothing to an empty channel", () => {
    expect(nextStep(reader(), at(), null, [])).toBeNull();
  });

  it("adds the pending line at the start of a turn", () => {
    const messages = [message(1)];
    expect(nextStep(reader(), at(), null, messages)).toEqual({
      addition: { kind: "line", messages },
      read: state({ shown: 1, line: { turn: "u1", toolCall: 0 } }),
    });
  });

  it("does not show a message in a line twice", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 0 } });
    expect(
      nextStep(reader(), at({ turn: "u2" }), read, [message(1)]),
    ).toBeNull();
  });

  it("shows only the messages not yet shown", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 0 } });
    const messages = [message(1), message(2)];
    expect(
      nextStep(reader(), at({ turn: "u2" }), read, messages),
    ).toMatchObject({
      addition: { kind: "line", messages: [messages[1]] },
      read: { given: 0, shown: 2, line: { turn: "u2", toolCall: 0 } },
    });
  });

  it.each([24, 20])(
    "holds the line back %i tool calls into the turn, less than 20 after the last",
    (toolCall) => {
      const read = state({ shown: 1, line: { turn: "u1", toolCall: 5 } });
      const messages = [message(1), message(2)];
      expect(nextStep(reader(), at({ toolCall }), read, messages)).toBeNull();
    },
  );

  it("adds the line again 20 tool calls after the last one", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 5 } });
    const messages = [message(1), message(2)];
    expect(
      nextStep(reader(), at({ toolCall: 25 }), read, messages),
    ).toMatchObject({
      addition: { kind: "line", messages: [messages[1]] },
      read: { shown: 2, line: { turn: "u1", toolCall: 25 } },
    });
  });

  it("adds the first line of a turn at any tool call", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 5 } });
    const messages = [message(1), message(2)];
    expect(
      nextStep(reader(), at({ turn: "u2", toolCall: 1 }), read, messages)
        ?.addition.kind,
    ).toBe("line");
  });

  it("adds a line inside a turn when none was added yet", () => {
    expect(
      nextStep(reader(), at({ toolCall: 3 }), null, [message(1)])?.addition
        .kind,
    ).toBe("line");
  });

  it("leaves a reply that does not mention the reader out of the line", () => {
    const messages = [message(1), message(2, { replyTo: "m1" })];
    expect(nextStep(reader(), at(), null, messages)).toMatchObject({
      addition: { kind: "line", messages: [messages[0]] },
      read: { shown: 2 },
    });
  });
});

describe("nextStep: 8 pending messages", () => {
  it("gives only the line for 7 pending messages", () => {
    expect(nextStep(reader(), at(), null, posts(7))?.addition.kind).toBe(
      "line",
    );
  });

  it("gives 8 pending messages in full", () => {
    const messages = posts(8);
    expect(nextStep(reader(), at(), null, messages)).toMatchObject({
      addition: { kind: "full", messages },
      read: { given: 8, delivery: null },
    });
  });

  it("counts neither own posts nor other replies as pending", () => {
    const messages = [
      ...posts(7),
      message(8, own),
      message(9, { replyTo: "m1" }),
    ];
    expect(nextStep(reader(), at(), null, messages)?.addition.kind).toBe(
      "line",
    );
  });
});

describe("nextStep: own posts and replies to them", () => {
  it("adds nothing for an own post, also one that mentions all", () => {
    const messages = [message(1, { ...own, text: "@all @builder" })];
    expect(nextStep(reader(), at(), null, messages)).toBeNull();
  });

  const thread = [
    message(1, own),
    message(2, { replyTo: "m1" }),
    message(3, { replyTo: "m1" }),
  ];

  it("counts the new replies to own posts", () => {
    expect(nextStep(reader(), at(), null, thread)).toMatchObject({
      addition: { kind: "replies", count: 2 },
      read: { replies: 3 },
    });
  });

  it("counts a reply only once", () => {
    const first = nextStep(reader(), at(), null, thread);
    const read = first?.read ?? null;
    expect(nextStep(reader(), at({ turn: "u2" }), read, thread)).toBeNull();
    const more = [...thread, message(4, { replyTo: "m1" })];
    expect(
      nextStep(reader(), at({ turn: "u2" }), read, more)?.addition,
    ).toEqual({ kind: "replies", count: 1 });
  });

  it("does not hold the count of replies back inside a turn", () => {
    const read = state({ shown: 1, line: { turn: "u1", toolCall: 0 } });
    expect(
      nextStep(reader(), at({ toolCall: 1 }), read, thread)?.addition,
    ).toEqual({ kind: "replies", count: 2 });
  });

  it("does not count own replies or replies to posts of others", () => {
    const messages = [
      message(1, own),
      message(2, { ...own, replyTo: "m1" }),
      message(3),
      message(4, { replyTo: "m3" }),
    ];
    const read = state({ shown: 4 });
    expect(nextStep(reader(), at(), read, messages)).toBeNull();
  });
});

describe("nextStep: old messages", () => {
  const old = (text: string) => [message(1, { text, createdAt: OLD })];

  it("shows a post older than the task as a headline once, also with a mention", () => {
    const messages = old("@builder");
    const first = nextStep(reader(), at(), null, messages);
    expect(first).toMatchObject({
      addition: { kind: "line", messages },
      read: { given: 0, shown: 1 },
    });
    expect(
      nextStep(reader(), at({ turn: "u2" }), first?.read ?? null, messages),
    ).toBeNull();
  });

  it("takes a message of the time the task was made as new", () => {
    const messages = [message(1, { text: "@builder", createdAt: SINCE })];
    expect(nextStep(reader(), at(), null, messages)?.addition.kind).toBe(
      "full",
    );
  });

  it("does not count old posts to the 8 pending", () => {
    const messages = [message(1, { createdAt: OLD }), ...posts(8).slice(1)];
    expect(nextStep(reader(), at(), null, messages)?.addition.kind).toBe(
      "line",
    );
  });

  it("gives an old mention of its agent in full to the first instance of the agent", () => {
    const messages = [
      message(1, { createdAt: OLD }),
      message(2, { text: "@builder", createdAt: OLD }),
    ];
    const first = reader({ firstOfAgent: true });
    expect(nextStep(first, at(), null, messages)?.addition).toEqual({
      kind: "full",
      messages: [messages[1]],
    });
  });

  it("keeps an old @all old for the first instance of an agent", () => {
    const first = reader({ firstOfAgent: true });
    expect(nextStep(first, at(), null, old("@all"))?.addition.kind).toBe(
      "line",
    );
  });

  it("gives an old post naming the reader's own task id in full", () => {
    const messages = [message(1, { text: "@t_me", createdAt: OLD })];
    expect(nextStep(reader(), at(), null, messages)?.addition).toEqual({
      kind: "full",
      messages,
    });
  });
});

describe("nextStep: tainted messages", () => {
  it("takes a tainted mention into the delivery", () => {
    const messages = [message(1, { text: "@builder", tainted: true })];
    expect(nextStep(reader(), at(), null, messages)).toMatchObject({
      addition: { kind: "full", messages },
      read: { given: 1 },
    });
  });

  it("takes a tainted post into the pending line", () => {
    const messages = [message(1, { tainted: true })];
    expect(nextStep(reader(), at(), null, messages)?.addition).toEqual({
      kind: "line",
      messages,
    });
  });
});

describe("nextStep: another context", () => {
  const given = state({
    given: 2,
    shown: 2,
    line: { turn: "u1", toolCall: 0 },
  });
  const inNew = (over: Partial<StepAt> = {}) => at({ context: "c2", ...over });

  it("shows what was given before again only as headlines, once", () => {
    const messages = [message(1, { text: "@builder" }), message(2)];
    const first = nextStep(reader(), inNew(), given, messages);
    expect(first).toEqual({
      addition: { kind: "line", messages },
      read: state({
        context: "c2",
        given: 2,
        before: 2,
        shown: 2,
        line: { turn: "u1", toolCall: 0 },
      }),
    });
    expect(
      nextStep(reader(), inNew({ turn: "u2" }), first?.read ?? null, messages),
    ).toBeNull();
  });

  it("gives in full only what was not given before", () => {
    const messages = [message(1), message(2), message(3, { text: "@builder" })];
    expect(nextStep(reader(), inNew(), given, messages)).toMatchObject({
      addition: { kind: "full", messages: [messages[2]] },
      read: { context: "c2", given: 3, before: 2 },
    });
  });

  it("does not hold the line back for a line of the earlier context", () => {
    expect(
      nextStep(reader(), inNew({ toolCall: 1 }), given, posts(2))?.addition
        .kind,
    ).toBe("line");
  });

  it("does not count replies again", () => {
    const messages = [message(1, own), message(2, { replyTo: "m1" })];
    const read = state({ shown: 2, replies: 2 });
    expect(nextStep(reader(), inNew(), read, messages)).toBeNull();
  });
});

describe("nextStep: delivery in parts", () => {
  const long = (seq: number) =>
    message(seq, { text: `@builder\n${"x".repeat(1400)}` });
  const messages = Array.from({ length: 12 }, (_, i) => long(i + 1));
  const size = (part: readonly ChannelMessage[]) =>
    stepText(CHANNEL, { kind: "full", messages: part }).length;

  it("puts into one part as many messages as fit in 8000 characters", () => {
    const first = nextStep(reader(), at(), null, messages);
    if (first?.addition.kind !== "full") throw new Error("no delivery");
    const count = first.addition.messages.length;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(messages.length);
    expect(first.addition.messages).toEqual(messages.slice(0, count));
    expect(size(messages.slice(0, count))).toBeLessThanOrEqual(8000);
    expect(size(messages.slice(0, count + 1))).toBeGreaterThan(8000);
    expect(first.read).toMatchObject({ given: count, delivery: 12 });
  });

  it("gives the next parts at the next steps, and a new message only after them", () => {
    const first = nextStep(reader(), at(), null, messages);
    const all = [...messages, message(13, { text: "@builder new" })];
    const parts: number[][] = [];
    let read = first?.read ?? null;
    let toolCall = 0;
    while (read?.delivery != null && toolCall < 20) {
      toolCall += 1;
      const step = nextStep(reader(), at({ toolCall }), read, all);
      if (step?.addition.kind !== "full") throw new Error("no next part");
      parts.push(step.addition.messages.map((m) => m.seq));
      read = step.read;
    }
    const given =
      first?.addition.kind === "full" ? first.addition.messages : [];
    expect([...given.map((m) => m.seq), ...parts.flat()]).toEqual(
      messages.map((m) => m.seq),
    );
    expect(read).toMatchObject({ given: 12, delivery: null });
    expect(
      nextStep(reader(), at({ toolCall: toolCall + 1 }), read, all)?.addition,
    ).toEqual({ kind: "full", messages: [all[12]] });
  });
});
