import type { MemoryOverview } from "../memory-types.ts";
import {
  agentProjects,
  agentStats,
  filterTopics,
  fullDay,
  plural,
  projectId,
  projectTitle,
  roleTopics,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import {
  Card,
  type DetailProps,
  FilterBar,
  Legend,
  Topics,
  topicsMeta,
} from "./MemoryDetail.tsx";
import { ForkChip, pick } from "./MemoryItems.tsx";
import { AgentOrigin } from "./OriginChip.tsx";
import { Avatar } from "./ui.tsx";

/** "role and 2 projects", "role", "2 projects". */
const scopes = (role: number, projects: number) =>
  [role > 0 && "role", projects > 0 && plural(projects, "project")]
    .filter(Boolean)
    .join(" and ");

/** One agent: its role notes, then a card per repo it has notes for. */
export function AgentDetail({
  id,
  data,
  projectRoute,
  ...rest
}: {
  id: string;
  data: MemoryOverview;
  projectRoute: (key: string) => Route;
} & DetailProps) {
  const { q, go } = rest;
  const s = agentStats(data, id);
  const role = roleTopics(data, id);
  const projects = agentProjects(data, id);
  const team = rest.agents.find((a) => a.id === id)?.team;
  const shown =
    filterTopics(role, q).length +
    projects.reduce((n, p) => n + filterTopics(p.topics, q).length, 0);
  return (
    <article className="mem-detail">
      <div className="mem-agent-head">
        <Avatar id={id} />
        <h2 translate="no">{id}</h2>
        <AgentOrigin id={id} />
        {team && <span className="chip mono">{`team:${team}`}</span>}
        <a className="mem-link" {...pick(go, { view: "agents", id })}>
          Agent details ›
        </a>
      </div>
      {s.notes === 0 ? (
        <p className="muted">
          {`${id} has no notes yet. It saves them with remember while it works.`}
        </p>
      ) : (
        <>
          <p className="mem-sum">
            {`${plural(s.notes, "note")} in ${plural(s.topics, "topic")} · ${scopes(s.roleTopics, s.projects)}`}
            {s.latest && ` · updated ${fullDay(s.latest)}`}
          </p>
          <Legend />
          <FilterBar q={q} shown={shown} onClear={rest.onClear} />
          <h3 className="section-label">Role notes · every project</h3>
          <Card
            head={
              <>
                <h4>Role</h4>
                {role.length > 0 && (
                  <span className="mem-meta">{topicsMeta(role)}</span>
                )}
              </>
            }
          >
            {role.length === 0 ? (
              <p className="muted">No role notes.</p>
            ) : (
              <Topics topics={role} q={q} />
            )}
          </Card>
          <h3 className="section-label">Projects</h3>
          {projects.map(({ project, topics }) => (
            <Card
              key={projectId(project, data.projects)}
              head={
                <>
                  <h4 translate="no" title={project.key}>
                    {projectTitle(project, data.projects)}
                  </h4>
                  <ForkChip k={project.key} />
                  {project.path && (
                    <span className="mono mem-path">{project.path}</span>
                  )}
                  <span className="mem-meta">{topicsMeta(topics)}</span>
                  <a
                    className="mem-link"
                    {...pick(
                      go,
                      projectRoute(projectId(project, data.projects)),
                    )}
                  >
                    Open repo ›
                  </a>
                </>
              }
            >
              <Topics topics={topics} q={q} />
            </Card>
          ))}
        </>
      )}
    </article>
  );
}
