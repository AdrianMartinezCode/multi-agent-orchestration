import type { Row } from "./model.ts";
import { retryText } from "./retries.ts";
import { failureText } from "./thread.ts";
import type { Approval } from "./wire.ts";

/** Claude Code's subagent tool (ADR 0048): `Agent`, called `Task` before. */
const SUBAGENT_TOOLS = ["Agent", "Task"];

/** How one transcript row looks: a CSS class, a head of alternating plain/bold parts, a body. */
export type RowView = { kind: string; head: string[]; body?: string };

export { clock } from "./format.ts";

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

/** "Bash git status", "send_message to writer": what the agent wants to do. */
export function approvalWhat(a: Approval): string {
  if (a.action === "send_message")
    return `send_message to ${String(a.args.to)}`;
  const subject = toolSubject(a.args);
  return `${a.action.replace(/^tool:/, "")}${subject ? ` ${subject}` : ""}`;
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
        const subject = toolSubject(e.args);
        const what = `${tool}${subject ? ` ${subject}` : ""}`;
        const type = e.args.subagent_type;
        if (e.decision === "allow" && SUBAGENT_TOOLS.includes(tool)) {
          const about = e.args.description;
          return {
            kind: "tool",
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
          return { kind: "tool", head: ["", e.agent, ` ✓ ${what}`] };
        }
        // An ask is not a failure: the action waits for the human (ADR 0037).
        return e.decision === "ask"
          ? {
              kind: "asked",
              head: [
                "",
                e.agent,
                ` asks to run ${what}, waiting for your approval`,
              ],
            }
          : {
              kind: "denied",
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
      return e.action === "remember"
        ? {
            kind: "note",
            head: ["", e.agent, " saved to memory"],
            body: String(e.args.note),
          }
        : null;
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
