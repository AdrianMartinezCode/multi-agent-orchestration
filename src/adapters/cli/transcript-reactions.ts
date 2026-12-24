// The human's own messages in a Claude session's transcript, and the small
// state the Stop hook keeps to send them (ADR 0172). The hook posts them to
// the server, which reads them for a rating of a task the session created.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Longest message sent, and most task ids kept per session. */
export const MESSAGE_MAX = 1000;
export const TASKS_KEPT = 20;

export type HumanMessage = {
  /** The transcript entry's id: one message is read once. */
  uuid: string;
  /** When the human wrote it, ISO. */
  at: string;
  text: string;
  /** When the human's message before it was written, null for the first ever. */
  prevAt: string | null;
};

/** What the hook remembers between two Stop events of one session. */
export type ReactionState = {
  /** The last tasks the session created, oldest first. */
  tasks: string[];
  /** When the last human message sent was written. */
  lastHumanAt: string | null;
};

/** Where the state lives, next to the transcript offset (`<session>.offset`). */
export const reactionsFile = (session: string) =>
  join("data", "notices", `${session}.reactions.json`);

const EMPTY = (): ReactionState => ({ tasks: [], lastHumanAt: null });

export function readReactionState(
  root: string,
  session: string,
): ReactionState {
  try {
    const v = JSON.parse(
      readFileSync(join(root, reactionsFile(session)), "utf8"),
    );
    const tasks: unknown = v?.tasks;
    const last: unknown = v?.lastHumanAt;
    return {
      tasks: Array.isArray(tasks)
        ? tasks.filter((t): t is string => typeof t === "string")
        : [],
      lastHumanAt: typeof last === "string" ? last : null,
    };
  } catch {
    return EMPTY();
  }
}

export function writeReactionState(
  root: string,
  session: string,
  state: ReactionState,
): void {
  const path = join(root, reactionsFile(session));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state)}\n`);
}

type Entry = {
  type?: string;
  uuid?: unknown;
  timestamp?: unknown;
  isMeta?: unknown;
  isSidechain?: unknown;
  isCompactSummary?: unknown;
  isVisibleInTranscriptOnly?: unknown;
  toolUseResult?: unknown;
  message?: { content?: unknown };
};

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const NOT_TYPED = [
  "<command-",
  "<local-command",
  "<bash-input>",
  "<bash-stdout>",
  "<bash-stderr>",
  "Stop hook feedback",
  "[Request interrupted",
];

/** The text a person typed in an entry's content, or null when it is not theirs. */
function typedText(content: unknown): string | null {
  let raw: string;
  if (typeof content === "string") {
    raw = content;
  } else if (Array.isArray(content) && content.length > 0) {
    const parts: string[] = [];
    for (const b of content) {
      if (b?.type !== "text" || typeof b.text !== "string") return null;
      parts.push(b.text);
    }
    raw = parts.join("\n");
  } else {
    return null;
  }
  const text = raw.replace(REMINDER, "").trim();
  if (text === "" || NOT_TYPED.some((p) => text.startsWith(p))) return null;
  return text.length > MESSAGE_MAX ? text.slice(0, MESSAGE_MAX) : text;
}

/**
 * The human's own messages in transcript lines, oldest first (ADR 0172): not
 * tool results, meta or sidechain entries, system reminders, command output or
 * hook feedback. `prevAt` is when the human wrote the message before the first.
 */
export function humanMessages(
  lines: string[],
  prevAt: string | null = null,
): HumanMessage[] {
  const out: HumanMessage[] = [];
  let before = prevAt;
  for (const line of lines) {
    let e: Entry;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof e !== "object" || e === null || e.type !== "user") continue;
    if (e.isMeta || e.isSidechain || e.isCompactSummary) continue;
    if (e.isVisibleInTranscriptOnly || e.toolUseResult !== undefined) continue;
    if (typeof e.uuid !== "string" || typeof e.timestamp !== "string") continue;
    const text = typedText(e.message?.content);
    if (text === null) continue;
    out.push({ uuid: e.uuid, at: e.timestamp, text, prevAt: before });
    before = e.timestamp;
  }
  return out;
}
