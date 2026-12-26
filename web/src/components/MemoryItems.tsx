import type { MouseEvent, ReactNode } from "react";
import type { MemoryProject } from "../memory-types.ts";
import {
  type AgentStats,
  isFork,
  matchWord,
  plural,
  projectStats,
  shortDay,
} from "../memory-view.ts";
import { formatRoute, type Route } from "../route.ts";
import { AgentOrigin } from "./OriginChip.tsx";
import { Avatar } from "./ui.tsx";

/** A link to an address: a plain click stays on the page, the rest is the browser's. */
export function pick(go: (r: Route) => void, to: Route) {
  return {
    href: formatRoute(to),
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      go(to);
    },
  };
}

type ItemProps = {
  to: Route;
  go: (r: Route) => void;
  selected: boolean;
  /** Matches of the filter; shown at the end of the meta line when set. */
  hits: number | null;
};

function Item({
  to,
  go,
  selected,
  children,
}: Pick<ItemProps, "to" | "go" | "selected"> & { children: ReactNode }) {
  return (
    <li>
      <a
        {...pick(go, to)}
        className={`mem-item${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
      >
        {children}
      </a>
    </li>
  );
}

const Date_ = ({ iso }: { iso: string | null }) =>
  iso ? (
    <time className="mi-date" dateTime={iso}>
      {shortDay(iso)}
    </time>
  ) : null;

const Hits = ({ n }: { n: number | null }) =>
  n === null ? null : (
    <>
      {" · "}
      <span className="hit">{matchWord(n)}</span>
    </>
  );

/** The `fork` chip of a repo whose key has a hash suffix; nothing for any other. */
export const ForkChip = ({ k }: { k: string }) =>
  isFork(k) ? <span className="chip fork">fork</span> : null;

/** A repo: folder name (and fork chip), date, path, and what is known about it. */
export function RepoItem({
  p,
  title,
  ...rest
}: { p: MemoryProject; title: string } & ItemProps) {
  const s = projectStats(p);
  return (
    <Item {...rest}>
      <span className="mi-top">
        <span className="mi-title" title={p.key}>
          {title}
        </span>
        <ForkChip k={p.key} />
        <Date_ iso={s.latest} />
      </span>
      {p.path && (
        <span className="mi-path mono" title={p.path}>
          {p.path}
        </span>
      )}
      <span className="mi-meta">
        {`${plural(s.agents, "agent")} · ${plural(s.notes, "note")} · `}
        {s.claudeNotes > 0
          ? `Claude Code ${s.claudeNotes}`
          : "no Claude Code notes"}
        <Hits n={rest.hits} />
      </span>
    </Item>
  );
}

/** An agent: avatar, name, date and its counts, or "No notes yet". */
export function AgentItem({
  id,
  stats,
  ...rest
}: { id: string; stats: AgentStats } & ItemProps) {
  return (
    <Item {...rest}>
      <span className="mi-top">
        <Avatar id={id} />
        <span className="mi-title" translate="no">
          {id}
        </span>
        <AgentOrigin id={id} />
        <Date_ iso={stats.latest} />
      </span>
      <span className="mi-meta">
        {stats.notes === 0
          ? "No notes yet"
          : `${plural(stats.roleTopics, "role topic")} · ${plural(stats.projects, "project")} · ${plural(stats.notes, "note")}`}
        <Hits n={rest.hits} />
      </span>
    </Item>
  );
}
