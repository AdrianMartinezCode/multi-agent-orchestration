import { type ReactNode, useState } from "react";
import { clock } from "../format.ts";
import { type HopGroup, handoffText } from "../rows.ts";
import { Avatar, Icon } from "./ui.tsx";

/**
 * Consecutive handoffs as one dashed line: who, to whom, how many and when.
 * It opens (click, Enter or Space) to the single rows.
 */
export function HopGroupRow({
  group,
  target,
  children,
}: {
  group: HopGroup;
  /** Who a handoff went to: the agent, or the team it went through. */
  target: (m: HopGroup["items"][number]["row"]["message"]) => string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { items } = group;
  const senders = [...new Set(items.map((i) => i.row.message.from))];
  const first = items[0]?.row.at ?? "";
  const last = items.at(-1)?.row.at ?? "";
  const range =
    first === last ? clock(first) : `${clock(first)}–${clock(last)}`;
  return (
    <div className="hop-group">
      <button
        type="button"
        className="hop-summary"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="hop-avatars">
          {senders.slice(0, 3).map((s) => (
            <Avatar key={s} id={s} />
          ))}
        </span>
        <span className="hop-sum-text">{handoffText(items, target)}</span>
        <time className="muted">{range}</time>
        <Icon.Expand
          className={open ? "chev open" : "chev"}
          aria-hidden="true"
          size={16}
        />
      </button>
      {open && <div className="hop-list">{children}</div>}
    </div>
  );
}
