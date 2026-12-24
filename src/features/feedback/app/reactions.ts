// Reading the human's messages for a rating (ADR 0172, step 2): which finished
// tasks a message may be about, the setting, the daily cap and the dedupe, then
// one call to the reader and, when it finds a rating, a stored reaction. It
// never throws: a failure is one line on stderr, as the route runs it in the
// background.

import { isSessionId } from "../../../core/app/notices.ts";
import { readableTask } from "../../../core/app/task-service.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { Clock } from "../../../ports/clock.ts";
import type {
  Repositories,
  Transactional,
} from "../../../ports/store/store.ts";
import type { Caller, Task } from "../../../ports/store/task.ts";
import type { Candidate, ReactionReader, Reading } from "../ports/reader.ts";
import type {
  FeedbackRepos,
  ReactionRepos,
  ReadOutcome,
} from "../ports/store.ts";
import { recordReaction } from "./reaction-rating.ts";
import { SUMMARY_MAX } from "./reader.ts";

/** Most messages one POST may carry, and the longest one. */
export const MAX_MESSAGES = 5;
export const MESSAGE_MAX = 1000;
/** Most task ids one POST may list. */
const MAX_TASKS = 50;
/** Most tasks one message is read against. */
export const MAX_CANDIDATES = 3;
/** How far back a message looks when there was no message before it. */
export const DEFAULT_WINDOW_MS = 2 * 60 * 60 * 1000;

export type ReactionMessage = {
  /** The transcript entry's id, which makes one message read once. */
  uuid: string;
  /** When the human wrote it, ISO. */
  at: string;
  /** When the human's message before it was written, ISO, when there was one. */
  prevAt?: string;
  text: string;
};

export type ReactionsBody = {
  /** The Claude Code session the messages come from. */
  session: string;
  /** Tasks the session created, as the hook found them, newest last. */
  tasks: string[];
  messages: ReactionMessage[];
};

export type ReactionDeps = {
  store: FeedbackRepos &
    ReactionRepos &
    Pick<Repositories, "tasks"> &
    Transactional;
  reader: ReactionReader;
  clock: Clock;
  /** One line to stderr by default. */
  log?: (line: string) => void;
};

const isTime = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));

/** The body as typed values, or what is wrong with it in one sentence. */
export function parseReactionsBody(raw: unknown): ReactionsBody | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return "expected a JSON object { session, tasks, messages }";
  }
  const { session, tasks, messages } = raw as Record<string, unknown>;
  if (typeof session !== "string" || !isSessionId(session)) {
    return "'session' is not a session id";
  }
  if (
    !Array.isArray(tasks) ||
    tasks.length > MAX_TASKS ||
    !tasks.every((t) => typeof t === "string" && t !== "")
  ) {
    return `'tasks' must be a list of at most ${MAX_TASKS} task ids`;
  }
  if (
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > MAX_MESSAGES
  ) {
    return `'messages' must hold 1 to ${MAX_MESSAGES} messages`;
  }
  const out: ReactionMessage[] = [];
  for (const m of messages) {
    const o = (typeof m === "object" && m !== null ? m : {}) as Record<
      string,
      unknown
    >;
    if (typeof o.uuid !== "string" || o.uuid === "" || o.uuid.length > 200) {
      return "each message needs a 'uuid'";
    }
    if (!isTime(o.at)) return "each message needs 'at' as a date";
    if (o.prevAt !== undefined && o.prevAt !== null && !isTime(o.prevAt)) {
      return "'prevAt' must be a date";
    }
    if (typeof o.text !== "string" || o.text.trim() === "") {
      return "each message needs its 'text'";
    }
    if (o.text.length > MESSAGE_MAX) {
      return `a message is longer than ${MESSAGE_MAX} characters`;
    }
    out.push({
      uuid: o.uuid,
      at: o.at,
      ...(typeof o.prevAt === "string" && { prevAt: o.prevAt }),
      text: o.text,
    });
  }
  return { session, tasks: tasks as string[], messages: out };
}

const clip = (s: string) =>
  s.length > SUMMARY_MAX ? s.slice(0, SUMMARY_MAX) : s;

const summary = (t: Task): Candidate => ({
  id: t.id,
  request: clip(t.input.trim()),
  result: clip((t.result ?? (t.error ? `failed: ${t.error}` : "")).trim()),
});

/**
 * The tasks that are finished and ended after the message before this one (or
 * the window's start) and before this one, newest first, at most 3, as the
 * reader is told of them. The dry run uses it too.
 */
export function candidatesAmong(
  tasks: Task[],
  m: { at: string; prevAt?: string | null | undefined },
): Candidate[] {
  const at = Date.parse(m.at);
  const since = m.prevAt ? Date.parse(m.prevAt) : at - DEFAULT_WINDOW_MS;
  return tasks
    .filter((t) => {
      const ended = Date.parse(t.updatedAt);
      return isFinal(t.state) && ended > since && ended < at;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_CANDIDATES)
    .map(summary);
}

/** The finished tasks of the list that `caller` may read and that `m` may be about. */
function candidatesFor(
  deps: ReactionDeps,
  caller: Caller,
  ids: string[],
  m: ReactionMessage,
): Candidate[] {
  const tasks: Task[] = [];
  for (const id of new Set(ids)) {
    try {
      tasks.push(readableTask(deps.store, caller, id));
    } catch {
      // Not readable by the caller, or gone.
    }
  }
  return candidatesAmong(tasks, m);
}

/** The days the cap was already reported for, per store, so it is said once a day. */
const capReported = new WeakMap<object, string>();

const stderr = (line: string) => process.stderr.write(`${line}\n`);

/** What a reading comes to, once recorded or skipped. */
function record(
  deps: ReactionDeps,
  caller: Caller,
  reading: Reading | null,
): ReadOutcome {
  if (!reading) return "unread";
  if (reading.rating === "none" || !reading.task) return "none";
  const kept = recordReaction(deps.store, caller, {
    taskId: reading.task,
    rating: reading.rating,
    ...(reading.lesson && { lesson: reading.lesson }),
    ...(reading.quote && { quote: reading.quote }),
  });
  return kept ? "rated" : "kept";
}

async function readOne(
  deps: ReactionDeps,
  caller: Caller,
  body: ReactionsBody,
  m: ReactionMessage,
): Promise<void> {
  const log = deps.log ?? stderr;
  const settings = deps.store.reactionSettings.get();
  if (!settings.enabled) return;
  const at = new Date(deps.clock.now()).toISOString();
  const day = at.slice(0, 10);
  if (deps.store.reactionReads.callsToday(day) >= settings.dailyCap) {
    if (capReported.get(deps.store) !== day) {
      capReported.set(deps.store, day);
      log(
        `feedback: reaction_skipped: the daily cap of ${settings.dailyCap} reads is reached; no more until tomorrow (UTC)`,
      );
    }
    return;
  }
  const key = `${body.session}:${m.uuid}`;
  // Claimed before the call: a message is never read twice, even after a crash.
  if (!deps.store.reactionReads.claim(key, body.session, null, at)) return;
  try {
    const candidates = candidatesFor(deps, caller, body.tasks, m);
    if (candidates.length === 0) {
      deps.store.reactionReads.finish(key, {
        rating: null,
        costUsd: null,
        outcome: "no_candidate",
      });
      return;
    }
    const { reading, costUsd } = await deps.reader.read({
      text: m.text,
      candidates,
      model: settings.model,
    });
    const outcome = record(deps, caller, reading);
    deps.store.reactionReads.finish(key, {
      taskId: reading?.task ?? null,
      rating: reading?.rating ?? null,
      costUsd,
      outcome,
    });
  } catch (e) {
    log(`feedback: reaction_error: ${key}: ${String(e)}`);
    try {
      deps.store.reactionReads.finish(key, {
        rating: null,
        costUsd: null,
        outcome: "error",
      });
    } catch {
      // The row stays as claimed, and counts as a call.
    }
  }
}

/**
 * Reads each message of the body, one after the other. Does nothing while the
 * setting is off or the day's cap is reached. Never throws.
 */
export async function readReactions(
  deps: ReactionDeps,
  caller: Caller,
  body: ReactionsBody,
): Promise<void> {
  for (const m of body.messages) {
    try {
      await readOne(deps, caller, body, m);
    } catch (e) {
      (deps.log ?? stderr)(`feedback: reaction_error: ${String(e)}`);
    }
  }
}
