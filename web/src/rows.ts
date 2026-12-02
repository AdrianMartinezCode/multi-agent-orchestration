import type { Row } from "./model.ts";
import { failureText } from "./thread.ts";
import type { Approval } from "./wire.ts";

/** Claude Code's subagent tool (ADR 0048): `Agent`, called `Task` before. */
const SUBAGENT_TOOLS = ["Agent", "Task"];

/** How one transcript row looks: a CSS class, a head of alternating plain/bold parts, a body. */
export type RowView = { kind: string; head: string[]; body?: string };

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour12: false });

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
      const mark = e.decision === "ask" ? " ? " : " ✗ ";
      const verb = e.decision === "deny" ? "denied" : "needs approval";
      const by = `${verb} by ${shortRule(e.rule)}`;
      if (e.action.startsWith("tool:")) {
        const tool = e.action.slice(5);
        const subject = toolSubject(e.args);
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
        return e.decision === "allow"
          ? {
              kind: "tool",
              head: ["", e.agent, " ✓ ", tool, subject ? `  ${subject}` : ""],
            }
          : {
              kind: "denied",
              head: [
                "",
                e.agent,
                mark,
                tool,
                `  ${by}${subject ? `  ${subject}` : ""}`,
              ],
            };
      }
      if (e.decision !== "allow") {
        const target =
          e.action === "send_message"
            ? String(e.args.to)
            : e.action === "turn"
              ? "turn"
              : "memory";
        return { kind: "denied", head: ["", e.agent, mark, target, `  ${by}`] };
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
      return {
        kind: "failed",
        head: [
          "",
          row.agent,
          row.status === "released"
            ? ` will retry: ${row.error ?? "released"}`
            : ` stopped: ${failureText(row.error, row.status)}`,
        ],
      };
  }
}
