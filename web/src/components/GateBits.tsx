import type { ReactNode } from "react";
import type { ClauseRef, D, Mode } from "../../../src/contract/gate.ts";
import { decisionTone, refText } from "../gate.ts";
import { formatRoute, type Route } from "../route.ts";

export const MODE_WORDS: Record<Mode, string> = {
  off: "off",
  non_allow: "asks and denials",
  all: "all decisions",
};

/** The decision as a word with its tone (never colour alone). */
export function DecisionChip({ d }: { d: D }) {
  return <span className={`gt-chip tone-${decisionTone(d)}`}>{d}</span>;
}

/** A note under a header: tone says how loud it is. */
export function Note({
  tone,
  children,
}: {
  tone: "info" | "warn" | "bad";
  children: ReactNode;
}) {
  return (
    <div className={`gt-note ${tone}`} role={tone === "bad" ? "alert" : "note"}>
      {children}
    </div>
  );
}

/** A page address as a link; the clause links add `#L<line>`. */
export function GateLink({
  to,
  hash = "",
  onOpen,
  className,
  children,
}: {
  to: Route;
  hash?: string;
  onOpen: (r: Route) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={formatRoute(to) + hash}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(to);
      }}
    >
      {children}
    </a>
  );
}

/** Where a clause lives in the rules browser. */
export const clauseRoute = (c: ClauseRef): Route => ({
  view: "gate",
  id: "rules",
  sub: c.origin,
});

/** `rules/core/gate.pl:57`, linked to that clause's page. */
export function ClauseLink({
  c,
  onOpen,
  open = false,
}: {
  c: ClauseRef;
  onOpen: (r: Route) => void;
  open?: boolean;
}) {
  return (
    <GateLink
      to={clauseRoute(c)}
      hash={`#L${c.line}`}
      onOpen={onOpen}
      className="gt-ref"
    >
      {open ? `Open ${refText(c)}` : refText(c)}
    </GateLink>
  );
}

export const when = (iso: string): string => iso.slice(0, 19).replace("T", " ");
