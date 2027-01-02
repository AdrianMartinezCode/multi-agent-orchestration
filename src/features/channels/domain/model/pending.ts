// What the next step of an instance adds from one channel, by the table "When an
// instance reads".

import type { Instance } from "./channel.ts";
import type { ChannelMessage } from "./channel-message.ts";
import { STEP_MAX_CHARS, stepText } from "./channel-text.ts";
import { matches, mentionsIn } from "./mention.ts";

/** So many pending messages are given in full without a mention. */
export const PENDING_IN_FULL = 8;
/** Inside a turn the pending line comes at most once in so many tool calls. */
export const TOOL_CALLS_BETWEEN_LINES = 20;

/** The instance that reads. */
export type Reader = Instance & {
  /** When its task was made: what is older is old. ISO 8601. */
  readonly since: string;
  /** No instance of its agent was in the channel before it. */
  readonly firstOfAgent: boolean;
};

/** Where a step is. */
export type StepAt = {
  /** The session, or the trigger message and its attempt. */
  readonly context: string;
  readonly turn: string;
  /** The tool calls of the turn so far; 0 at its start. */
  readonly toolCall: number;
};

/** What is kept for one instance and channel. */
export type ReadState = {
  readonly context: string;
  /** The last message given in full. */
  readonly given: number;
  /** What was given in an earlier context: up to this number. */
  readonly before: number;
  /** The last message a pending line of this context went up to. */
  readonly shown: number;
  /** The last message whose replies to own posts were counted. */
  readonly replies: number;
  /** Up to here the replies to own posts were read; counting is not reading. */
  readonly repliesRead: number;
  /** A delivery in full that has not ended: the last message it gives. */
  readonly delivery: number | null;
  /** Where the last pending line was added. */
  readonly line: { readonly turn: string; readonly toolCall: number } | null;
};

export type Addition =
  | { readonly kind: "full"; readonly messages: readonly ChannelMessage[] }
  | { readonly kind: "line"; readonly messages: readonly ChannelMessage[] }
  | { readonly kind: "replies"; readonly count: number };

export type NextStep = {
  readonly addition: Addition;
  /** To be stored when the text is added. */
  readonly read: ReadState;
};

/** What an instance has to do with the messages of its channel. */
function sortFor(reader: Reader, messages: readonly ChannelMessage[]) {
  const mentionsReader = (message: ChannelMessage) =>
    mentionsIn(message.text, message.authorTaskId).some((word) =>
      matches(word, reader),
    );
  const ownPosts = new Set(
    messages
      .filter((m) => m.replyTo === null && m.authorTaskId === reader.taskId)
      .map((m) => m.id),
  );
  const others = messages.filter((m) => m.authorTaskId !== reader.taskId);
  return {
    mentionsReader,
    /** The posts of others and the replies that mention the reader. */
    relevant: others.filter((m) => m.replyTo === null || mentionsReader(m)),
    /** The other replies to its own posts: only counted. */
    answers: others.filter(
      (m) =>
        m.replyTo !== null && ownPosts.has(m.replyTo) && !mentionsReader(m),
    ),
  };
}

/**
 * What `read` gives: what is pending, and the new replies to own posts. A step
 * counts a tainted message as given but only announces it, and no read gives its
 * text yet, so each one is still not read.
 */
export function unread(
  reader: Reader,
  context: string,
  stored: ReadState | null,
  messages: readonly ChannelMessage[],
): ChannelMessage[] {
  const read = readIn(context, stored);
  const { relevant, answers } = sortFor(reader, messages);
  const wanted = new Set([
    ...relevant.filter((m) => m.seq > read.given || m.tainted),
    ...answers.filter((m) => m.seq > read.repliesRead || m.tainted),
  ]);
  return messages.filter((m) => wanted.has(m));
}

/**
 * The read state after the agent read `seen` itself, null when nothing changes.
 * A number moves only up to the first message it has not seen.
 */
export function afterReading(
  reader: Reader,
  context: string,
  stored: ReadState | null,
  messages: readonly ChannelMessage[],
  seen: readonly ChannelMessage[],
): ReadState | null {
  const read = readIn(context, stored);
  const { relevant, answers } = sortFor(reader, messages);
  const ids = new Set(seen.map((m) => m.id));
  const upTo = (from: number, all: readonly ChannelMessage[]) => {
    const missed = all.find((m) => m.seq > from && !ids.has(m.id));
    return missed ? missed.seq - 1 : (messages.at(-1)?.seq ?? from);
  };
  const given = upTo(read.given, relevant);
  const repliesRead = upTo(read.repliesRead, answers);
  if (given === read.given && repliesRead === read.repliesRead) return null;
  const ended = read.delivery !== null && given >= read.delivery;
  return {
    ...read,
    given,
    repliesRead,
    delivery: ended ? null : read.delivery,
  };
}

/** The read state as `context` sees it: what another one was given is old. */
function readIn(context: string, stored: ReadState | null): ReadState {
  if (stored?.context === context) return stored;
  return {
    context,
    given: stored?.given ?? 0,
    before: stored?.given ?? 0,
    shown: 0,
    replies: stored?.replies ?? 0,
    repliesRead: stored?.repliesRead ?? 0,
    delivery: stored?.delivery ?? null,
    line: null,
  };
}

/** The next part of a delivery: what of `queue` fits into one step. */
function deliver(
  queue: readonly ChannelMessage[],
  until: number,
  read: ReadState,
): NextStep {
  const fits = (count: number) => {
    const messages = queue.slice(0, count);
    const channelId = messages[0]?.channelId ?? "";
    const text = stepText(channelId, { kind: "full", messages });
    return text.length <= STEP_MAX_CHARS;
  };
  let count = 1;
  while (count < queue.length && fits(count + 1)) count += 1;
  const messages = queue.slice(0, count);
  const unfinished = count < queue.length;
  return {
    addition: { kind: "full", messages },
    read: {
      ...read,
      given: unfinished ? (messages.at(-1)?.seq ?? until) : until,
      delivery: unfinished ? until : null,
    },
  };
}

function lineMayCome(at: StepAt, { line }: ReadState): boolean {
  if (at.toolCall === 0 || line === null || line.turn !== at.turn) return true;
  return at.toolCall - line.toolCall >= TOOL_CALLS_BETWEEN_LINES;
}

/**
 * `messages` are all of the channel, by their number. Null: nothing is added and
 * nothing has to be stored.
 */
export function nextStep(
  reader: Reader,
  at: StepAt,
  stored: ReadState | null,
  messages: readonly ChannelMessage[],
): NextStep | null {
  const read = readIn(at.context, stored);
  const last = messages.at(-1)?.seq ?? 0;
  const { mentionsReader, relevant, answers } = sortFor(reader, messages);
  /**
   * Older than the task: it is only ever a headline and starts nothing, unless
   * it names this task, or its agent and this is the first instance of it.
   */
  const isOld = (message: ChannelMessage) => {
    if (message.createdAt >= reader.since) return false;
    const words = mentionsIn(message.text, message.authorTaskId);
    return !(
      words.includes(reader.taskId) ||
      (reader.firstOfAgent && words.includes(reader.agent))
    );
  };

  const pending = relevant.filter((m) => m.seq > read.given && !isOld(m));

  const until = read.delivery;
  if (until !== null) {
    const rest = pending.filter((m) => m.seq <= until);
    if (rest.length > 0) return deliver(rest, until, read);
  }
  const end = pending.at(-1)?.seq;
  if (
    end !== undefined &&
    (pending.length >= PENDING_IN_FULL || pending.some(mentionsReader))
  ) {
    return deliver(pending, end, read);
  }

  const unshown = relevant.filter(
    (m) =>
      m.seq > read.shown &&
      (m.seq > read.given || m.seq <= read.before || isOld(m)),
  );
  if (unshown.length > 0) {
    if (!lineMayCome(at, read)) return null;
    const line = { turn: at.turn, toolCall: at.toolCall };
    return {
      addition: { kind: "line", messages: unshown },
      read: { ...read, delivery: null, shown: last, line },
    };
  }

  // A reply is counted once, and not when it was read before.
  const counted = Math.max(read.replies, read.repliesRead);
  const count = answers.filter((m) => m.seq > counted).length;
  if (count === 0) return null;
  return {
    addition: { kind: "replies", count },
    read: { ...read, delivery: null, replies: last },
  };
}
