import { describeDecision } from "../../core/domain/gate.ts";
import type { TurnOutcome } from "../../ports/runner.ts";
import type { AuditEntry } from "../../ports/store/audit.ts";
import type { LogRow } from "../../ports/store/log.ts";

const NAME_WIDTH = 8;
const BODY_WIDTH = 70;

/** Local wall-clock time, HH:MM:SS. */
export function clock(iso: string): string {
  return new Date(iso).toTimeString().slice(0, 8);
}

/** One line, quoted, cut to `BODY_WIDTH` characters. */
export function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const cut =
    flat.length > BODY_WIDTH ? `${flat.slice(0, BODY_WIDTH - 1)}…` : flat;
  return `"${cut}"`;
}

// Names longer than the column keep one space after them.
const pad = (name: string) =>
  name.padEnd(Math.max(NAME_WIDTH, name.length + 1));

/**
 * One `log` line per row, or null for rows the message lines already show
 * (allowed sends) and turns with no final text.
 */
export function formatLogRow(row: LogRow): string | null {
  const at = clock(row.at);
  switch (row.type) {
    case "message": {
      const m = row.message;
      const state =
        m.status === "failed"
          ? `  [failed: ${m.lastError ?? "unknown"}]`
          : m.status === "done"
            ? ""
            : `  [${m.status}]`;
      const to = m.team ? `team:${m.team} (${m.to})` : m.to;
      return `${at}  ${pad(m.from)}→ ${pad(to)} ${quote(m.body)}${state}`;
    }
    case "audit": {
      const e = row.entry;
      if (e.action.startsWith("tool:")) return formatToolRow(at, e);
      const target = auditTarget(e);
      if (e.decision !== "allow") {
        return `${at}  ${pad(e.agent)}${mark(e)} ${pad(target)} ${describeDecision(e)}`;
      }
      if (e.action === "ask_human") {
        return `${at}  ${pad(e.agent)}? ${pad(target)} ${quote(String(e.args.question ?? ""))}`;
      }
      if (e.action === "remember" || e.action === "forget") {
        const sign = e.action === "remember" ? "+" : "-";
        return `${at}  ${pad(e.agent)}${sign} ${pad(target)} ${quote(String(e.args.note ?? ""))}`;
      }
      if (e.action === "recall") return `${at}  ${pad(e.agent)}  ${target}`;
      return null;
    }
    default: {
      const t = row.turn;
      if (!t.outputText.trim()) return null;
      return `${at}  ${pad(t.agent)}= ${pad("output")} ${quote(t.outputText)}`;
    }
  }
}

const MEMORY_VERBS = {
  remember: "saved to",
  recall: "read",
  forget: "removed a note from",
} as const;

/** `saved to role memory · testing` and the like (ADR 0125). */
export function memoryLabel(
  action: keyof typeof MEMORY_VERBS,
  args: Record<string, unknown>,
): string {
  const scope = String(args.scope ?? "role");
  const topic = args.topic === undefined ? "" : ` · ${String(args.topic)}`;
  return `${MEMORY_VERBS[action]} ${scope} memory${topic}`;
}

/** What a non-tool audit row acted on: an agent, the human, a task, memory. */
function auditTarget(e: AuditEntry): string {
  switch (e.action) {
    case "send_message":
      return String(e.args.to ?? "?");
    case "create_task":
      return `task→${String(e.args.agent ?? "?")}`;
    case "update_task":
    case "reply_task":
    case "cancel_task":
      return e.action;
    case "turn":
      return "turn";
    case "ask_human":
      return "human";
    case "remember":
    case "recall":
    case "forget":
      return memoryLabel(e.action, e.args);
    default:
      return e.action;
  }
}

/** What a Claude Code tool call acted on: the command, a path, or a pattern. */
function toolSubject(args: Record<string, unknown>): string {
  for (const key of [
    "command",
    "file_path",
    "notebook_path",
    "pattern",
    "query",
    "url",
    "path",
  ]) {
    if (typeof args[key] === "string") return args[key];
  }
  return "";
}

/** ✗ for a denial, ? for an action waiting for approval (ADR 0037). */
const mark = (e: AuditEntry) => (e.decision === "ask" ? "?" : "✗");

/** `coder ✓ Bash "ls"` or `coder ✗ Bash denied by bash_allowed "git push"`. */
function formatToolRow(at: string, e: AuditEntry): string {
  const tool = e.action.slice("tool:".length);
  const subject = toolSubject(e.args);
  const tail = subject ? ` ${quote(subject)}` : "";
  return e.decision === "allow"
    ? `${at}  ${pad(e.agent)}✓ ${pad(tool)}${tail}`
    : `${at}  ${pad(e.agent)}${mark(e)} ${pad(tool)} ${describeDecision(e)}${tail}`;
}

/** The line `run` prints after each turn. */
export function formatOutcome(o: TurnOutcome): string {
  const what = `${o.message.to} ← ${o.message.from}`;
  const tail = o.error ? `: ${o.error}` : "";
  return `${clock(new Date().toISOString())}  ${what}  ${o.status}${tail}`;
}
