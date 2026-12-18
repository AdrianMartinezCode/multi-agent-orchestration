import type { ReactNode } from "react";
import type { MemoryProject, MemoryTopicView } from "../memory-types.ts";
import {
  claudePath,
  claudeRows,
  filterClaude,
  filterTopics,
  fullDay,
  latestDate,
  needle,
  plural,
  projectStats,
  projectTitle,
  topicsNotes,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import type { AgentCard } from "../wire.ts";
import { ForkChip, pick } from "./MemoryItems.tsx";
import { ClaudeTopic, MemoryTopic } from "./MemoryTopic.tsx";
import { AgentOrigin } from "./OriginChip.tsx";
import { Avatar } from "./ui.tsx";

export type DetailProps = {
  agents: AgentCard[];
  /** The filter text; "" shows everything. */
  q: string;
  /** The address of an agent's notes (`/memory?agent=<id>`). */
  agentRoute: (id: string) => Route;
  go: (r: Route) => void;
  onClear: () => void;
};

/** "3 topics · 6 notes · Dec 14, 2026". */
export function topicsMeta(topics: MemoryTopicView[]): string {
  const latest = latestDate(topics.map((t) => t.modified));
  return [
    plural(topics.length, "topic"),
    plural(topicsNotes(topics), "note"),
    ...(latest ? [fullDay(latest)] : []),
  ].join(" · ");
}

/** What "always loaded" means, said once per detail. */
export function Legend() {
  return (
    <p className="hint mem-legend">
      <span className="chip always">always loaded</span> the agent reads these
      notes in every prompt; other topics load when it looks them up.
    </p>
  );
}

/** "Showing 3 topics that match "pnpm"." with a way out. */
export function FilterBar({
  q,
  shown,
  onClear,
}: {
  q: string;
  shown: number;
  onClear: () => void;
}) {
  if (needle(q) === "") return null;
  return (
    <p className="mem-filterbar" role="status">
      {`Showing ${plural(shown, "topic")} that ${shown === 1 ? "matches" : "match"} "${q.trim()}".`}
      <button type="button" className="btn secondary" onClick={onClear}>
        Clear filter
      </button>
    </p>
  );
}

/** A card's topics; with a filter only the matching ones, or a line saying none do. */
export function Topics({
  topics,
  q,
  scope,
}: {
  topics: MemoryTopicView[];
  q: string;
  scope?: string;
}) {
  const shown = filterTopics(topics, q);
  if (shown.length === 0 && topics.length > 0) {
    return <p className="muted">{`No topics match "${q.trim()}" here.`}</p>;
  }
  return shown.map((t) => (
    <MemoryTopic key={t.name} topic={t} q={q} {...(scope && { scope })} />
  ));
}

/** A white card: a header over its rows. */
export function Card({
  head,
  className = "",
  children,
}: {
  head: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card mem-card ${className}`.trim()}>
      <header className="mem-card-head">{head}</header>
      {children}
    </section>
  );
}

function AgentCardFor({
  id,
  topics,
  agents,
  agentRoute,
  go,
  q,
}: { id: string; topics: MemoryTopicView[] } & DetailProps) {
  const team = agents.find((a) => a.id === id)?.team;
  return (
    <Card
      head={
        <>
          <Avatar id={id} />
          <h4 translate="no">{id}</h4>
          <AgentOrigin id={id} />
          {team && <span className="chip mono">{`team:${team}`}</span>}
          <span className="mem-meta">{topicsMeta(topics)}</span>
          <a className="mem-link" {...pick(go, agentRoute(id))}>
            {`All of ${id}'s notes ›`}
          </a>
        </>
      }
    >
      <Topics topics={topics} q={q} />
    </Card>
  );
}

function ClaudeCard({ project, q }: { project: MemoryProject; q: string }) {
  const all = claudeRows(project.claude);
  const rows = filterClaude(all, q);
  const latest = latestDate(all.map((r) => r.modified));
  return (
    <Card
      className="claude"
      head={
        <>
          <h4>Claude Code (your notes)</h4>
          <span className="chip">read-only</span>
          {all.length > 0 && (
            <span className="mem-meta">
              {[
                plural(all.length, "note"),
                ...(latest ? [fullDay(latest)] : []),
              ].join(" · ")}
            </span>
          )}
        </>
      }
    >
      {all.length === 0 ? (
        <p className="muted">No Claude Code notes for this repo.</p>
      ) : (
        <>
          <p className="hint">
            From <code>{claudePath(project.claude?.dir ?? "")}</code>. Agents
            don't see these unless you opt this repo in.
          </p>
          {rows.length === 0 && (
            <p className="muted">{`No topics match "${q.trim()}" here.`}</p>
          )}
          {rows.map((r) => (
            <ClaudeTopic key={r.file} row={r} q={q} />
          ))}
        </>
      )}
    </Card>
  );
}

/** One repo: what each agent noted, then what the human's Claude Code did. */
export function ProjectDetail({
  project,
  ...rest
}: { project: MemoryProject } & DetailProps) {
  const s = projectStats(project);
  const shown =
    project.agents.reduce(
      (n, a) => n + filterTopics(a.topics, rest.q).length,
      0,
    ) + filterClaude(claudeRows(project.claude), rest.q).length;
  return (
    <article className="mem-detail">
      <h2>
        <span translate="no">{projectTitle(project)}</span>{" "}
        <ForkChip k={project.key} />
        {project.path && <span className="mono mem-path"> {project.path}</span>}
      </h2>
      <p className="mem-sum">
        {`${plural(s.notes, "note")}: ${s.agentNotes} from ${plural(s.agents, "agent")}, ${s.claudeNotes} of yours`}
        {s.latest && ` · updated ${fullDay(s.latest)}`}
      </p>
      <Legend />
      <FilterBar q={rest.q} shown={shown} onClear={rest.onClear} />
      <h3 className="section-label">Agents' notes</h3>
      {project.agents.length === 0 ? (
        <p className="muted">No agent has notes for this repo yet.</p>
      ) : (
        project.agents.map((a) => (
          <AgentCardFor
            key={a.agent}
            id={a.agent}
            topics={a.topics}
            {...rest}
          />
        ))
      )}
      <h3 className="section-label">Your notes</h3>
      <ClaudeCard project={project} q={rest.q} />
    </article>
  );
}
