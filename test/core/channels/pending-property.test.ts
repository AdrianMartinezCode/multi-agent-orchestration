// Random channels, readers and steps: what must hold in every order of them.

import { describe, expect, it } from "vitest";
import type { ChannelMessage } from "../../../src/features/channels/domain/model/channel-message.ts";
import { stepText } from "../../../src/features/channels/domain/model/channel-text.ts";
import {
  matches,
  mentionsIn,
} from "../../../src/features/channels/domain/model/mention.ts";
import {
  nextStep,
  type Reader,
  type ReadState,
} from "../../../src/features/channels/domain/model/pending.ts";
import { mulberry32, type Random } from "../workflows/support/random-graphs.ts";

const CHANNEL = "task:t_owner";
const AGENTS = ["builder", "tester"] as const;
const SEEDS = 60;
const ACTIONS = 150;

type Member = {
  readonly reader: Reader;
  read: ReadState | null;
  context: number;
  turn: number;
  toolCall: number;
  /** `context:seq` of what was given in full. */
  readonly inContext: Set<string>;
  readonly given: Set<number>;
};

const seen = {
  full: 0,
  parts: 0,
  lines: 0,
  replies: 0,
  taintedInSteps: 0,
  contextChanges: 0,
  newReaders: 0,
};

/** What went wrong, over all seeds. */
const failures = {
  twice: [] as string[],
  missed: [] as string[],
  leaked: [] as string[],
  tooLong: [] as string[],
  endless: [] as string[],
};

const time = (tick: number) =>
  new Date(Date.UTC(2027, 0, 2) + tick * 1000).toISOString();

function simulate(seed: number): void {
  const random: Random = mulberry32(seed);
  const messages: ChannelMessage[] = [];
  const members: Member[] = [];
  let tick = 0;

  const join = (agent: string, ownsChannel: boolean) => {
    tick += 1;
    members.push({
      reader: {
        taskId: `t_${members.length}`,
        agent,
        ownsChannel,
        since: time(tick),
        firstOfAgent: !members.some((m) => m.reader.agent === agent),
      },
      read: null,
      context: 0,
      turn: 0,
      toolCall: 0,
      inContext: new Set(),
      given: new Set(),
    });
  };

  const write = () => {
    tick += 1;
    const seq = messages.length + 1;
    const author = random.pick(members).reader;
    const posts = messages.filter((m) => m.replyTo === null);
    const replyTo =
      posts.length > 0 && random.chance(0.35) ? random.pick(posts).id : null;
    const mention = random.chance(0.35)
      ? `@${random.pick([
          "lead",
          "all",
          ...AGENTS,
          random.pick(members).reader.taskId,
        ])}`
      : "";
    const tainted = random.chance(0.15);
    const mark = tainted ? `SECRET-${seq}` : `plain-${seq}`;
    const filler = "x".repeat(random.chance(0.4) ? random.int(900, 1300) : 20);
    messages.push({
      id: `m${seq}`,
      channelId: CHANNEL,
      seq,
      replyTo,
      authorTaskId: author.taskId,
      authorAgent: author.agent,
      text: `${mark} ${mention}\n${mark} ${filler}`,
      tainted,
      createdAt: time(tick),
    });
  };

  const step = (member: Member): boolean => {
    const context = `c${member.context}`;
    const next = nextStep(
      member.reader,
      { context, turn: `u${member.turn}`, toolCall: member.toolCall },
      member.read,
      [...messages],
    );
    if (next === null) return false;
    member.read = next.read;
    const { addition } = next;
    const where = `seed ${seed}, ${member.reader.taskId}`;
    if (addition.kind === "full") {
      seen.full += 1;
      if (next.read.delivery !== null) seen.parts += 1;
      for (const one of addition.messages) {
        const key = `${context}:${one.seq}`;
        if (member.inContext.has(key)) {
          failures.twice.push(`${where}, ${key}`);
        }
        member.inContext.add(key);
        member.given.add(one.seq);
      }
    } else if (addition.kind === "line") {
      seen.lines += 1;
    } else {
      seen.replies += 1;
    }
    if (
      addition.kind !== "replies" &&
      addition.messages.some((m) => m.tainted)
    ) {
      seen.taintedInSteps += 1;
    }
    const text = stepText(CHANNEL, addition);
    if (text.includes("SECRET")) failures.leaked.push(where);
    if (text.length > 8000) {
      failures.tooLong.push(`${where}: ${text.length}`);
    }
    return true;
  };

  join("architect", true);
  join("builder", false);

  for (let i = 0; i < ACTIONS; i += 1) {
    const roll = random.int(0, 99);
    if (roll < 35) {
      write();
    } else if (roll < 38 && members.length < 6) {
      join(random.pick(AGENTS), false);
      seen.newReaders += 1;
    } else if (roll < 43) {
      const member = random.pick(members);
      member.context += 1;
      member.turn += 1;
      member.toolCall = 0;
      seen.contextChanges += 1;
    } else {
      const member = random.pick(members);
      if (random.chance(0.3)) {
        member.turn += 1;
        member.toolCall = 0;
      } else {
        member.toolCall += random.int(1, 30);
      }
      step(member);
    }
  }

  for (const member of members) {
    let steps = 0;
    do {
      member.turn += 1;
      member.toolCall = 0;
      steps += 1;
    } while (step(member) && steps < 1000);
    const { reader } = member;
    if (steps === 1000) {
      failures.endless.push(`seed ${seed}, ${reader.taskId}`);
    }
    for (const one of messages) {
      if (one.tainted || one.authorTaskId === reader.taskId) continue;
      const mentions = mentionsIn(one.text, one.authorTaskId);
      if (!mentions.some((word) => matches(word, reader))) continue;
      const old = one.createdAt < reader.since;
      if (old && !(reader.firstOfAgent && mentions.includes(reader.agent))) {
        continue;
      }
      if (!member.given.has(one.seq)) {
        failures.missed.push(`seed ${seed}, ${reader.taskId}, ${one.seq}`);
      }
    }
  }
}

let done = false;
/** Runs all seeds once; inside a test, so a throw fails the test. */
function run(): void {
  if (done) return;
  for (let seed = 1; seed <= SEEDS; seed += 1) simulate(seed);
  done = true;
}

describe("nextStep over random channels", () => {
  it("gives no message in full twice to one reader in one context", () => {
    run();
    expect(failures.twice).toEqual([]);
  });

  it("gives every untainted mention that is not old in full in the end", () => {
    run();
    expect(failures.endless).toEqual([]);
    expect(failures.missed).toEqual([]);
  });

  it("puts no text of a tainted message into a step", () => {
    run();
    expect(failures.leaked).toEqual([]);
  });

  it("adds at most 8000 characters in one step", () => {
    run();
    expect(failures.tooLong).toEqual([]);
  });

  it("meets deliveries in parts, tainted messages and context changes", () => {
    run();
    for (const [what, count] of Object.entries(seen)) {
      expect(count, what).toBeGreaterThan(0);
    }
  });
});
