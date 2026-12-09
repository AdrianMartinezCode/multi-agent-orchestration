import type { ChatItem } from "../chat.ts";
import { type RowView, rowView } from "../rows.ts";

/** Rows a turn's tool calls make: allowed, asked or denied. */
const TOOL_KINDS = new Set(["tool", "asked", "denied"]);

export type ToolItem = {
  key: number;
  kind: "tools";
  agent: string;
  lines: RowView[];
};

/**
 * Consecutive tool rows of one turn become one group (ADR 0061): a real
 * Claude turn makes dozens of tool calls, which drowned the conversation.
 */
export function groupTools(items: ChatItem[]): (ChatItem | ToolItem)[] {
  const out: (ChatItem | ToolItem)[] = [];
  let open: (ToolItem & { turn: string | undefined }) | null = null;
  for (const item of items) {
    const row = item.kind === "row" ? item.row : null;
    const v = row?.type === "audit" ? rowView(row) : null;
    if (row?.type === "audit" && v && TOOL_KINDS.has(v.kind)) {
      const turn = row.entry.messageId;
      if (open && open.agent === row.entry.agent && open.turn === turn) {
        open.lines.push(v);
        continue;
      }
      open = {
        key: item.key,
        kind: "tools",
        agent: row.entry.agent,
        turn,
        lines: [v],
      };
      out.push(open);
      continue;
    }
    open = null;
    out.push(item);
  }
  return out;
}

/** One tool call as a line, or several in a group that opens; asks and denials keep it open. */
export function ToolGroup({
  group,
  approvalId,
}: {
  group: ToolItem;
  /** The pending approval these asks stand for: the one card is the place to act. */
  approvalId?: string | undefined;
}) {
  const line = (v: RowView, i: number) => (
    <div key={i} className={`line ${v.kind}`}>
      <span className="line-head">{v.head.join("").trim()}</span>
      {v.kind === "asked" && approvalId && (
        <>
          {" "}
          <a
            href={`#approval-${approvalId}`}
            onClick={(e) => {
              e.preventDefault();
              document
                .getElementById(`approval-${approvalId}`)
                ?.scrollIntoView({ block: "center" });
            }}
          >
            Go to the approval
          </a>
        </>
      )}
    </div>
  );
  const [only] = group.lines;
  if (group.lines.length === 1 && only) return line(only, 0);
  const count = (k: string) => group.lines.filter((v) => v.kind === k).length;
  const asked = count("asked");
  const denied = count("denied");
  const last = group.lines.at(-1);
  const latest = last
    ? last.head.join("").trim().replace(`${group.agent} `, "")
    : "";
  return (
    <details className="tools" open={asked + denied > 0}>
      <summary>
        <b>{group.agent}</b> used {group.lines.length} tools
        {denied > 0 && <span className="mark error">{denied} denied</span>}
        <span className="muted latest">latest: {latest}</span>
      </summary>
      {group.lines.map(line)}
    </details>
  );
}
