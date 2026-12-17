import type { ChatItem } from "./chat.ts";
import type { Row } from "./model.ts";
import { retryText } from "./retries.ts";
import { failureText } from "./thread.ts";
import type { Approval } from "./wire.ts";

/** Claude Code's subagent tool (ADR 0048): `Agent`, called `Task` before. */
const SUBAGENT_TOOLS = ["Agent", "Task"];

/** How one transcript row looks: a CSS class, a head of alternating plain/bold parts, a body. */
export type RowView = {
  kind: string;
  head: string[];
  body?: string;
  /** The tool a tool row stands for (`Read`, `Bash`), for the group's summary. */
  tool?: string;
};

export { clock } from "./format.ts";

const MEMORY_VERBS = {
  remember: "saved to",
  recall: "read",
  forget: "removed a note from",
} as const;

/** `saved to role memory · testing`, as `src/adapters/cli/format.ts` says it (ADR 0125). */
export function memoryLabel(
  action: keyof typeof MEMORY_VERBS,
  args: Record<string, unknown>,
): string {
  const scope = String(args.scope ?? "role");
  const topic = args.topic === undefined ? "" : ` · ${String(args.topic)}`;
  return `${MEMORY_VERBS[action]} ${scope} memory${topic}`;
}

/** A message between agents, shown as a link to its subconversation. */
export type HopItem = ChatItem & { kind: "link" };
/** Consecutive handoffs, shown as one line that opens (design step 5). */
export type HopGroup = { key: number; kind: "hops"; items: HopItem[] };

/**
 * Two or more consecutive handoffs become one group, keyed by the first. Rows
 * that show nothing (an allowed `send_message`) do not break a run.
 */
export function groupHops<T extends { kind: string }>(
  items: T[],
): (T | HopGroup)[] {
  const out: (T | HopGroup)[] = [];
  let run: HopItem[] = [];
  const flush = () => {
    const [first] = run;
    if (first && run.length > 1) {
      out.push({ key: first.key, kind: "hops", items: run });
    } else out.push(...(run as unknown as T[]));
    run = [];
  };
  for (const item of items) {
    if (item.kind === "link") {
      run.push(item as unknown as HopItem);
      continue;
    }
    const row = (item as { row?: Row }).row;
    if (row?.type === "audit" && rowView(row) === null) continue;
    flush();
    out.push(item);
  }
  flush();
  return out;
}

/** "ui-lead handed off to a, b · 3 handoffs": who handed off, to whom (each once). */
export function handoffText(
  items: HopItem[],
  target: (m: HopItem["row"]["message"]) => string,
): string {
  const once = (names: string[]) => [...new Set(names)].join(", ");
  const from = once(items.map((i) => i.row.message.from));
  const to = once(items.map((i) => target(i.row.message)));
  return `${from} handed off to ${to} · ${items.length} handoffs`;
}

const shortRule = (rule: string) => rule.replace(/\/\d+$/, "");

/** What a Claude Code tool call acted on: the command, a path, or a pattern. */
export function toolSubject(args: Record<string, unknown>): string {
  for (const key of [
    "command",
    "file_path",
    "notebook_path",
    "pattern",
    "query",
    "url",
    "path",
  ]) {
    const value = args[key];
    if (typeof value === "string") return value;
  }
  return "";
}

/** Longest a value, and the whole summary, may run in a tool line. */
const VALUE_MAX = 80;
const SUMMARY_MAX = 200;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** One argument value on one line: first line of text, JSON for the rest. */
function argValue(value: unknown): string {
  const text =
    typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  const [first = ""] = text.trim().split("\n");
  return clip(first === text.trim() ? first : `${first} …`, VALUE_MAX);
}

/**
 * What a tool call was given, on one line: the subject when it has one
 * (`git status`, a path), the skill a `Skill` call loads, the type of a
 * subagent call, otherwise its
 * arguments as `key: value` (`state: completed · message: Done`).
 */
export function toolArgs(tool: string, args: Record<string, unknown>): string {
  if (tool === "Skill" && typeof args.skill === "string") {
    const extra = typeof args.args === "string" ? argValue(args.args) : "";
    return extra ? `${args.skill} ${extra}` : args.skill;
  }
  if (SUBAGENT_TOOLS.includes(tool) && typeof args.subagent_type === "string") {
    const about = args.description;
    return typeof about === "string"
      ? `${args.subagent_type} ${argValue(about)}`
      : args.subagent_type;
  }
  const subject = toolSubject(args);
  if (subject) return clip(subject, SUMMARY_MAX);
  const parts = Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}: ${argValue(v)}`);
  return clip(parts.join(" · "), SUMMARY_MAX);
}

/** "Bash git status", "send_message to writer": what the agent wants to do. */
export function approvalWhat(a: Approval): string {
  if (a.action === "send_message")
    return `send_message to ${String(a.args.to)}`;
  const tool = a.action.replace(/^tool:/, "");
  const subject = toolArgs(tool, a.args);
  return `${tool}${subject ? ` ${subject}` : ""}`;
}

/** The view of a row, or null for rows the transcript leaves out. */
export function rowView(row: Row): RowView | null {
  switch (row.type) {
    case "message": {
      const m = row.message;
      return {
        kind: m.from === "human" ? "human" : "msg",
        head: ["", m.from, " → ", m.to],
        body: m.body,
      };
    }
    case "audit": {
      const e = row.entry;
      const rule = shortRule(e.rule);
      if (e.action.startsWith("tool:")) {
        const tool = e.action.slice(5);
        const subject = toolArgs(tool, e.args);
        const what = `${tool}${subject ? ` ${subject}` : ""}`;
        const type = e.args.subagent_type;
        if (e.decision === "allow" && SUBAGENT_TOOLS.includes(tool)) {
          const about = e.args.description;
          return {
            kind: "tool",
            tool,
            head: [
              "",
              e.agent,
              " used subagent ",
              typeof type === "string" ? type : "subagent",
              typeof about === "string" ? `  ${about}` : "",
            ],
          };
        }
        if (e.decision === "allow") {
          return { kind: "tool", tool, head: ["", e.agent, ` ✓ ${what}`] };
        }
        // An ask is not a failure: the action waits for the human (ADR 0037).
        return e.decision === "ask"
          ? {
              kind: "asked",
              tool,
              head: [
                "",
                e.agent,
                ` asks to run ${what}, waiting for your approval`,
              ],
            }
          : {
              kind: "denied",
              tool,
              head: ["", e.agent, ` ✗ ${what}, denied by ${rule}`],
            };
      }
      if (e.decision !== "allow") {
        const target =
          e.action === "send_message"
            ? `message ${String(e.args.to)}`
            : e.action === "turn"
              ? "take a turn"
              : "save to memory";
        return e.decision === "ask"
          ? {
              kind: "asked",
              head: [
                "",
                e.agent,
                ` asks to ${target}, waiting for your approval (${rule})`,
              ],
            }
          : {
              kind: "denied",
              head: ["", e.agent, ` ✗ ${target}, denied by ${rule}`],
            };
      }
      if (e.action === "ask_human") {
        const options = Array.isArray(e.args.options) ? e.args.options : [];
        return {
          kind: "question",
          head: ["", e.agent, " asks you"],
          body: [
            String(e.args.question),
            ...options.map((o) => `- ${String(o)}`),
          ].join("\n"),
        };
      }
      if (Object.hasOwn(MEMORY_VERBS, e.action)) {
        const action = e.action as keyof typeof MEMORY_VERBS;
        return {
          kind: "note",
          head: ["", e.agent, ` ${memoryLabel(action, e.args)}`],
          ...(action !== "recall" && { body: String(e.args.note ?? "") }),
        };
      }
      return null;
    }
    case "turn":
      return row.turn.outputText.trim()
        ? {
            kind: "output",
            head: ["", row.turn.agent, " output"],
            body: row.turn.outputText,
          }
        : null;
    case "failure":
      // A released turn goes back to the queue and is tried again.
      if (row.status === "released") {
        return {
          kind: "retrying",
          head: ["", row.agent, retryText(row).slice(row.agent.length)],
        };
      }
      return {
        kind: row.status === "cancelled" ? "cancelled" : "failed",
        head: [
          "",
          row.agent,
          ` stopped: ${failureText(row.error, row.status)}`,
        ],
      };
  }
}
