import { useState } from "react";
import { api } from "../api.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { MemoryOverview } from "../memory-types.ts";
import {
  addressRoute,
  agentIds,
  agentMatches,
  findProject,
  type MemoryAddress,
  type MemorySort,
  needle,
  projectMatches,
  projectTitle,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import type { AgentCard } from "../wire.ts";
import { ListDetail } from "./ListDetail.tsx";
import { AgentDetail } from "./MemoryAgentDetail.tsx";
import { MemoryChanges } from "./MemoryChanges.tsx";
import { FilterBar, ProjectDetail } from "./MemoryDetail.tsx";
import { MemoryList } from "./MemoryList.tsx";

type Props = {
  /** `GET /api/memory`; null until it has loaded. */
  data: MemoryOverview | null;
  /** Why the last load failed. */
  error: string;
  onRetry: () => void;
  agents: AgentCard[];
  /** What the address says (`/memory?project=…`). */
  address: MemoryAddress;
  /** Typing replaces the history entry (`replace`); picking pushes one. */
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

const NONE = {
  project: "Pick a repo to see what your agents and you have noted about it.",
  agent: "Pick an agent to see its role notes and its notes per repo.",
};

/**
 * Memory: what the agents know about each repo and what the human's Claude
 * Code knows, side by side (ADR 0152). The address holds the pick and the filter.
 */
export function MemoryView({
  data,
  error,
  onRetry,
  agents,
  address,
  onRoute,
}: Props) {
  const [sort, setSort] = useState<MemorySort>("recent");
  // Proposals from outside sessions; read when the view loads (ADR 0169).
  const [changeTries, setChangeTries] = useState(0);
  const fetched = useFetched(
    api.memoryChanges,
    `memory-changes:${changeTries}`,
  );
  const changes = Array.isArray(fetched.data) ? fetched.data : [];
  const changesDone = () => {
    setChangeTries((n) => n + 1);
    onRetry();
  };
  const { mode, q } = address;
  const picked = mode === "project" ? address.project : address.agent;
  const ids = agentIds(data, agents);
  const setQuery = (next: string) =>
    onRoute(addressRoute({ ...address, q: next }), { replace: true });
  const back = addressRoute({ mode, q });

  const message = (text: string) => <p className="muted mem-none">{text}</p>;
  const filtering = needle(q) !== "";
  const anyMatch =
    data !== null &&
    (mode === "project"
      ? data.projects.some((p) => projectMatches(p, q) > 0)
      : ids.some((id) => agentMatches(data, id, q) > 0));
  const common = {
    agents,
    q,
    go: (r: Route) => onRoute(r),
    onClear: () => setQuery(""),
    agentRoute: (id: string) => addressRoute({ agent: id, q }),
  };
  let detail = null;
  if (data !== null && filtering && !anyMatch && picked !== null) {
    detail = (
      <div className="mem-none">
        <FilterBar q={q} shown={0} onClear={common.onClear} />
        <p className="muted">{`No topics match "${q.trim()}" here.`}</p>
      </div>
    );
  } else if (data !== null && !(filtering && !anyMatch)) {
    const project = findProject(data.projects, picked);
    detail =
      picked === null ? (
        message(NONE[mode])
      ) : mode === "project" ? (
        project ? (
          <ProjectDetail
            key={picked}
            project={project}
            title={projectTitle(project, data.projects)}
            {...common}
          />
        ) : (
          message(`No memory for "${picked}". It may have been removed.`)
        )
      ) : ids.includes(picked) ? (
        <AgentDetail
          key={picked}
          id={picked}
          data={data}
          projectRoute={(key) =>
            addressRoute({ mode: "project", project: key, q })
          }
          {...common}
        />
      ) : (
        message(`No memory for "${picked}". It may have been removed.`)
      );
  }
  return (
    <ListDetail
      className="memory"
      picked={picked !== null}
      back={back}
      backLabel={mode === "project" ? "Repos" : "Agents"}
      onBack={() => onRoute(back)}
      list={
        <MemoryList
          data={data}
          error={error}
          onRetry={onRetry}
          agents={ids}
          address={address}
          sort={sort}
          onSort={setSort}
          go={common.go}
          onQuery={setQuery}
          pending={changes.length}
        />
      }
      detail={
        <>
          <MemoryChanges changes={changes} onDone={changesDone} />
          {detail}
        </>
      }
    />
  );
}
