import { useContext } from "react";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import {
  addressRoute,
  fullDay,
  isFork,
  latestDate,
  plural,
  projectTitle,
  topicsNotes,
} from "../memory-view.ts";
import type { AgentDetails } from "../wire.ts";
import { MemoryTopic } from "./MemoryTopic.tsx";
import { RouteLink } from "./RouteLink.tsx";

type Memory = AgentDetails["memory"];

/**
 * The agent's notes by scope, read-only (ADR 0125): a white card like the
 * sections above it, each topic a row of the Memory view, with a link there (ADR 0152).
 */
export function AgentMemory({
  memory,
  agent,
}: {
  memory: Memory;
  agent: string;
}) {
  const open = useContext(OpenRouteContext);
  const rows = [
    ...memory.role.map((topic) => ({
      topic,
      scope: "Role",
      key: "role",
      fork: false,
    })),
    ...memory.projects.flatMap((p) =>
      p.topics.map((topic) => ({
        topic,
        scope: projectTitle(p, memory.projects),
        key: p.key,
        fork: isFork(p.key),
      })),
    ),
  ];
  const latest = latestDate(rows.map((r) => r.topic.modified));
  return (
    <section aria-label="Memory" className="card agent-memory">
      <header className="mem-card-head">
        <h3 className="section-label">Memory</h3>
        {rows.length > 0 && (
          <>
            <span className="mem-meta">
              {[
                `${plural(topicsNotes(rows.map((r) => r.topic)), "note")} in ${plural(rows.length, "topic")}`,
                ...(latest ? [fullDay(latest)] : []),
              ].join(" · ")}
            </span>
            <RouteLink
              className="mem-link"
              to={addressRoute({ agent })}
              onOpen={open}
            >
              Open in Memory ›
            </RouteLink>
          </>
        )}
      </header>
      <p className="hint">
        Notes the agent saves with remember. Role notes apply in every project;
        project notes load only when it works on that repo.
      </p>
      {rows.length === 0 ? (
        <p className="hint memory-empty">
          No notes yet. The agent saves them with remember while it works.
        </p>
      ) : (
        rows.map((r) => (
          <MemoryTopic
            key={`${r.key}/${r.topic.name}`}
            topic={r.topic}
            scope={r.scope}
            fork={r.fork}
          />
        ))
      )}
    </section>
  );
}
