import type { MemoryProject, MemoryTopicView } from "../memory-types.ts";
import {
  claudeRows,
  fullDay,
  latestDate,
  plural,
  projectStats,
  projectTitle,
  topicsNotes,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import type { AgentCard } from "../wire.ts";
import { pick } from "./MemoryList.tsx";
import { ClaudeTopic, MemoryTopic } from "./MemoryTopic.tsx";
import { Avatar } from "./ui.tsx";

export type DetailProps = {
  agents: AgentCard[];
  /** The address of an agent's notes (`/memory?agent=<id>`). */
  agentRoute: (id: string) => Route;
  go: (r: Route) => void;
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

/** One white card per agent: its identity, its meta and its topics. */
function AgentCardFor({
  id,
  topics,
  agents,
  agentRoute,
  go,
}: { id: string; topics: MemoryTopicView[] } & DetailProps) {
  const team = agents.find((a) => a.id === id)?.team;
  return (
    <section className="card mem-card">
      <header className="mem-card-head">
        <Avatar id={id} />
        <h4 translate="no">{id}</h4>
        {team && <span className="chip mono">{`team:${team}`}</span>}
        <span className="mem-meta">{topicsMeta(topics)}</span>
        <a className="mem-link" {...pick(go, agentRoute(id))}>
          {`All of ${id}'s notes ›`}
        </a>
      </header>
      {topics.map((t) => (
        <MemoryTopic key={t.name} topic={t} />
      ))}
    </section>
  );
}

function ClaudeCard({ project }: { project: MemoryProject }) {
  const rows = claudeRows(project.claude);
  const latest = latestDate(rows.map((r) => r.modified));
  return (
    <section className="card mem-card claude">
      <header className="mem-card-head">
        <h4>Claude Code (your notes)</h4>
        <span className="chip">read-only</span>
        {rows.length > 0 && (
          <span className="mem-meta">
            {[
              plural(rows.length, "note"),
              ...(latest ? [fullDay(latest)] : []),
            ].join(" · ")}
          </span>
        )}
      </header>
      {rows.length === 0 ? (
        <p className="muted">No Claude Code notes for this repo.</p>
      ) : (
        <>
          <p className="hint">
            From{" "}
            <code>{`~/.claude/projects/${project.claude?.dir}/memory`}</code>.
            Agents don't see these unless you opt this repo in.
          </p>
          {rows.map((r) => (
            <ClaudeTopic key={r.file} row={r} />
          ))}
        </>
      )}
    </section>
  );
}

/** One repo: what each agent noted, then what the human's Claude Code did. */
export function ProjectDetail({
  project,
  ...rest
}: { project: MemoryProject } & DetailProps) {
  const s = projectStats(project);
  return (
    <article className="mem-detail">
      <h2>
        <span translate="no">{projectTitle(project)}</span>
        {project.path && <span className="mono mem-path"> {project.path}</span>}
      </h2>
      <p className="mem-sum">
        {`${plural(s.notes, "note")}: ${s.agentNotes} from ${plural(s.agents, "agent")}, ${s.claudeNotes} of yours`}
        {s.latest && ` · updated ${fullDay(s.latest)}`}
      </p>
      <Legend />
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
      <ClaudeCard project={project} />
    </article>
  );
}
