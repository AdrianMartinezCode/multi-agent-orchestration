import { useState } from "react";
import type { MemoryOverview } from "../memory-types.ts";
import {
  addressRoute,
  type MemoryAddress,
  type MemorySort,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import type { AgentCard } from "../wire.ts";
import { ListDetail } from "./ListDetail.tsx";
import { ProjectDetail } from "./MemoryDetail.tsx";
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
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

/**
 * Memory: what the agents know about each repo and what the human's Claude
 * Code knows, side by side (ADR 0152). The address holds the pick.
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
  const go = (r: Route) => onRoute(r);
  const { project, q } = address;
  const picked = project !== null;
  const found = data?.projects.find((p) => p.key === project);
  const back = addressRoute({ mode: "project", q });
  return (
    <ListDetail
      className="memory"
      picked={picked}
      back={back}
      backLabel="Repos"
      onBack={() => onRoute(back)}
      list={
        <MemoryList
          p={{
            data,
            error,
            onRetry,
            agentCount: agents.length,
            sort,
            onSort: setSort,
          }}
          selected={project}
          routeOf={(key) => addressRoute({ mode: "project", project: key, q })}
          go={go}
        />
      }
      detail={
        data === null ? null : !picked ? (
          <p className="muted mem-none">
            Pick a repo to see what your agents and you have noted about it.
          </p>
        ) : found ? (
          <ProjectDetail
            key={found.key}
            project={found}
            agents={agents}
            agentRoute={(id) => addressRoute({ agent: id, q })}
            go={go}
          />
        ) : (
          <p className="muted mem-none">
            {`No memory for "${project}". It may have been removed.`}
          </p>
        )
      }
    />
  );
}
